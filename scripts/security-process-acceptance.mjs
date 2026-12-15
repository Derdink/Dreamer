import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { createLauncherRuntime } = require('../desktop/launcher-runtime.cjs');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = await fs.realpath(path.join(root, 'fixtures', 'security'));
const work = await fs.mkdtemp(path.join(fixtures, 'process-case-'));
const statuses = [], logs = [];
let applicationSpawnCount = 0, controlHelperSpawnCount = 0, unrelated = null, runtime = null;
const isAlive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };

try {
  unrelated = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { cwd: work, windowsHide: true, stdio: 'ignore' });
  await new Promise((resolve, reject) => { unrelated.once('spawn', resolve); unrelated.once('error', reject); });
  const unrelatedPid = unrelated.pid;
  const spawnOwned = (command, args, options) => { if (path.resolve(command).toLowerCase() === path.resolve(process.execPath).toLowerCase()) applicationSpawnCount++; else controlHelperSpawnCount++; return spawn(command, args, options); };
  runtime = createLauncherRuntime({
    platform: process.platform,
    env: { ...process.env },
    spawnImpl: spawnOwned,
    onLog: event => logs.push(event),
    onStatus: event => statuses.push(event)
  });
  const target = {
    command: process.execPath,
    args: ['-e', `process.stdout.write('O'.repeat(120000));setInterval(()=>{},1000)`],
    cwd: work,
    readiness: { type: 'process', stableForMs: 180, timeoutMs: 3000 },
    shutdown: { gracePeriodMs: 150 }
  };
  const launched = await runtime.start('owned-fixture', target, 'security-process');
  assert.equal(launched.status, 'running');
  await new Promise(resolve => setTimeout(resolve, 150));
  const record = runtime.processes.get('owned-fixture');
  assert.ok(record?.child?.pid);
  assert.ok(record.stdoutText.length <= 65536, `stdout retention exceeded cap: ${record.stdoutText.length}`);
  const second = await runtime.start('owned-fixture', target, 'duplicate-request');
  assert.equal(second.status, 'running');
  assert.equal(applicationSpawnCount, 1, 'duplicate launch spawned a second application process');
  const stopResult = await runtime.stop('owned-fixture');
  assert.equal(stopResult.status, 'stopped');
  assert.equal(runtime.has('owned-fixture'), false);
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.equal(isAlive(unrelatedPid), true, 'stopping the owned tree affected an unrelated fixture process');
  assert.ok(statuses.some(event => event.status === 'running'));
  assert.ok(statuses.some(event => event.status === 'stopped'));
  const result = {
    status: 'PASS',
    electronVersion: require('electron/package.json').version,
    platform: process.platform,
    checks: ['owned process readiness', 'duplicate launch prevention', 'stdout retention bounded at 64 KiB', 'owned shutdown completes', 'unrelated process remains alive'],
    spawnedApplicationProcesses: applicationSpawnCount,
    ownedProcessControlHelpers: controlHelperSpawnCount,
    outputBytesObserved: logs.filter(event => event.stream === 'stdout').reduce((sum, event) => sum + event.text.length, 0),
    unrelatedProcessAliveAfterStop: true
  };
  await fs.writeFile(path.join(fixtures, 'process-acceptance.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  const failure = { status: 'FAIL', platform: process.platform, error: error.stack || error, applicationSpawnCount, controlHelperSpawnCount, logs: logs.slice(-10), statuses };
  await fs.writeFile(path.join(fixtures, 'process-acceptance.json'), JSON.stringify(failure, null, 2));
  console.error(JSON.stringify(failure, null, 2));
  process.exitCode = 1;
} finally {
  if (runtime) for (const id of runtime.activeIds()) await runtime.stop(id).catch(() => {});
  if (unrelated && unrelated.exitCode === null && unrelated.signalCode === null) {
    unrelated.kill();
    await new Promise(resolve => unrelated.once('exit', resolve));
  }
  const real = await fs.realpath(work).catch(() => '');
  if (real && real.startsWith(fixtures + path.sep) && path.basename(real).startsWith('process-case-')) await fs.rm(real, { recursive: true, force: true });
}
