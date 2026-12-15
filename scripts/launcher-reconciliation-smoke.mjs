import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const require = createRequire(import.meta.url);
const { discoverProject } = require('../desktop/launcher-discovery.cjs');
const { defaultLauncherReason, invalidLauncherReason, persistLauncherAcceptance, reconcileLaunchers, requiresExplicitAcceptance } = require('../desktop/launcher-reconcile.cjs');
const { normalizeV1 } = require('../desktop/launcher-manifest.cjs');
const { resolveInvocation } = require('../desktop/launcher-runtime.cjs');
const root = await mkdtemp(path.join(os.tmpdir(), 'dreamer-launcher-review-'));
try {
  const appRoot = path.join(root, 'fixture-app');
  await mkdir(appRoot, { recursive: true });
  await writeFile(path.join(appRoot, 'package.json'), JSON.stringify({
    name: 'fixture-app', packageManager: 'pnpm@10.14.0',
    scripts: {
      start: 'node server.js', dev: 'vite', preview: 'vite preview',
      check: 'npm run test && npm run build', typecheck: 'tsc --noEmit',
      'validate:artifact': 'bash scripts/validate-artifact.sh',
      'db:generate': 'drizzle-kit generate', test: 'node --test', build: 'vite build'
    }
  }, null, 2));
  await writeFile(path.join(appRoot, 'server.js'), 'process.stdin.resume();\n');
  const discovery = await discoverProject(appRoot);
  assert.equal(discovery.packageManager, 'pnpm');
  assert.deepEqual(discovery.targets.map(target => [target.packageScript, target.stage]).sort(), [['dev', 'development'], ['preview', 'development'], ['start', 'live']]);
  assert.equal(discovery.targets.find(target => target.stage === 'live')?.default, true);

  const legacy = {
    id: 'fixture-id', path: appRoot, name: 'Fixture', background: '17', brandColor: '#123456',
    targets: [
      { name: 'Development', command: 'npm', args: [], cwd: appRoot, default: true },
      { id: 'package-dev', name: 'dev (pnpm script)', stage: 'development', kind: 'process', command: 'pnpm', args: ['run', 'dev'], cwd: appRoot, default: false, discoverySource: 'project-configuration', packageScript: 'dev', scriptCommand: 'vite' },
      { id: 'package-typecheck', name: 'typecheck (npm script)', stage: 'live', kind: 'process', command: 'npm', args: ['run', 'typecheck'], cwd: appRoot, default: false, discoverySource: 'project-configuration', packageScript: 'typecheck', scriptCommand: 'tsc --noEmit' }
    ]
  };
  const review = reconcileLaunchers(legacy, discovery);
  assert.match(review.invalid[0].invalidReason, /Bare npm/);
  assert.equal(review.accepted.length, 0, 'auto-merged generated target must wait for explicit acceptance');
  assert.equal(review.proposals.some(target => target.packageScript === 'start'), true);
  assert.equal(review.proposals.some(target => target.packageScript === 'typecheck'), false, 'stale generated maintenance tasks must not reappear as launch candidates');
  assert.equal(invalidLauncherReason(legacy.targets[0], appRoot).length > 0, true, 'invalid default cannot be executed');
  assert.equal(requiresExplicitAcceptance(legacy.targets[1]), true, 'undocumented old auto-merge cannot execute before acceptance');
  assert.equal(requiresExplicitAcceptance(legacy.targets[1], true), false, 'previous exact approval preserves an approved launcher');
  const existingValid = { id: 'hand-configured-live', name: 'Existing Live', stage: 'live', command: 'node', args: ['server.js'], cwd: appRoot, default: true };
  const preserved = reconcileLaunchers({ ...legacy, targets: [legacy.targets[0], existingValid] }, discovery);
  assert.equal(preserved.accepted.some(target => target.id === 'hand-configured-live' && target.default), true, 'valid saved legacy launcher remains selected');

  const persisted = path.join(root, 'applications.json');
  await writeFile(persisted, JSON.stringify([legacy], null, 2));
  const live = discovery.targets.find(target => target.packageScript === 'start');
  await persistLauncherAcceptance(persisted, 'fixture-id', live, discovery, true);
  const reopenedAfterRestart = JSON.parse(await readFile(persisted, 'utf8'))[0];
  const freshProcess = spawnSync(process.execPath, ['-e', 'process.stdout.write(require("node:fs").readFileSync(process.argv[1],"utf8"))', persisted], { encoding: 'utf8' });
  assert.equal(freshProcess.status, 0, 'fresh process must be able to reload the accepted registry');
  const restartedRegistry = JSON.parse(freshProcess.stdout)[0];
  const afterRestart = reconcileLaunchers(reopenedAfterRestart, discovery);
  assert.equal(afterRestart.accepted.some(target => target.packageScript === 'start' && target.default), true);
  assert.equal(restartedRegistry.targets.some(target => target.packageScript === 'start' && target.default && target.dreamerAccepted), true);
  assert.equal(restartedRegistry.name, 'Fixture');
  assert.equal(restartedRegistry.background, '17');
  assert.equal(restartedRegistry.brandColor, '#123456');
  await assert.rejects(() => persistLauncherAcceptance(persisted, 'fixture-id', { ...live, stage: 'development' }, discovery, true), /no valid Live launcher/);

  const unacceptedLive = { ...live, dreamerAccepted: false, default: false };
  const devOnly = { ...legacy, targets: [legacy.targets[0], unacceptedLive] };
  await writeFile(persisted, JSON.stringify([devOnly], null, 2));
  const devProposal = discovery.targets.find(target => target.packageScript === 'dev');
  assert.match(defaultLauncherReason(devProposal, [live], appRoot), /Only Live/, 'an accepted compatible Live launcher takes precedence');
  assert.equal(defaultLauncherReason(devProposal, [], appRoot), '', 'an unaccepted Live proposal does not block an explicit Development default');
  assert.equal(defaultLauncherReason(devProposal, [legacy.targets[0], { ...live, compatibilityWarnings: ['Unavailable on Windows'] }], appRoot), '', 'a blocked Live candidate does not prevent a Development default');
  await persistLauncherAcceptance(persisted, 'fixture-id', devProposal, discovery, true, []);
  const devSaved = JSON.parse(await readFile(persisted, 'utf8'))[0];
  assert.equal(devSaved.targets.filter(target => target.default).length, 1);
  assert.equal(devSaved.targets.find(target => target.default).stage, 'development');
  const v1Target = { id: 'dev', name: 'Development', stage: 'development', kind: 'hosted', url: 'https://example.com' };
  const v1 = normalizeV1({ manifestVersion: 1, name: 'Fixture', defaultLauncherId: 'dev', targets: [v1Target] }, appRoot);
  assert.equal(v1.status, 'valid');
  assert.equal(v1.targets[0].default, true);
  assert.equal(normalizeV1({ manifestVersion: 1, name: 'Fixture', defaultLauncherId: 'beta', targets: [{ ...v1Target, id: 'beta', stage: 'beta' }] }, appRoot).status, 'invalid');

  const scriptRoot = path.join(root, 'batch-chain');
  await mkdir(path.join(scriptRoot, 'scripts'), { recursive: true });
  await writeFile(path.join(scriptRoot, 'Start Audio Filter.cmd'), '@echo off\npushd "%~dp0"\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\\start-lan.ps1"\n');
  await writeFile(path.join(scriptRoot, 'scripts', 'start-lan.ps1'), "$venvPython = Join-Path $projectRoot '.venv\\Scripts\\python.exe'\n$env:DD_MUSIC_PORT = '8766'\n& $venvPython -m dd_music_smoke.dev_server\n");
  const batchDiscovery = await discoverProject(scriptRoot);
  const batch = batchDiscovery.targets.find(target => target.scriptPath?.endsWith('Start Audio Filter.cmd'));
  assert.ok(batch, 'multiword CMD startup script should be detected');
  assert.equal(batch.stage, 'development');
  assert.equal(batch.ports.includes(8766), true);
  assert.equal(batch.scriptChain.some(file => file.endsWith('start-lan.ps1')), true);
  assert.equal(batch.mayInstallDependencies, false);
  const batchFile = 'D:\\Programs\\saga\\music-test\\Start Audio Filter.cmd';
  const batchInvocation = resolveInvocation('C:\\Windows\\System32\\cmd.exe', ['/d','/s','/c', `""${batchFile}""`], { platform: 'win32', env: {} });
  assert.equal(batchInvocation.args[3], `call "${batchFile}"`);
  assert.equal(batchInvocation.windowsVerbatimArguments, true, 'cmd.exe must receive the batch invocation without Node argv quote escaping');

  const managedRoot = path.join(root, 'managed-background-service');
  await mkdir(path.join(managedRoot, 'scripts'), { recursive: true });
  await writeFile(path.join(managedRoot, 'Start Managed.cmd'), '@echo off\npowershell.exe -File "%~dp0scripts\\run.ps1"\n');
  await writeFile(path.join(managedRoot, 'scripts', 'run.ps1'), '$gateway = Start-Process node.exe -ArgumentList "server.js" -PassThru\ntry { npm.cmd run dev } finally { Stop-Process -InputObject $gateway }\n');
  const managed = await discoverProject(managedRoot);
  assert.equal(managed.targets[0]?.detached, false, 'a captured background helper with explicit cleanup is managed by its foreground launcher');

  const detachedRoot = path.join(root, 'detached-service');
  await mkdir(detachedRoot, { recursive: true });
  await writeFile(path.join(detachedRoot, 'Start Detached.bat'), '@echo off\nstart /min node.exe server.js\n');
  const detached = await discoverProject(detachedRoot);
  assert.equal(detached.targets[0]?.detached, true, 'unowned detached startup remains blocked');

  const siteRoot = path.join(root, 'site-windows-warning');
  await mkdir(siteRoot, { recursive: true });
  await writeFile(path.join(siteRoot, 'package.json'), JSON.stringify({ scripts: { dev: 'node local-dev.mjs', start: 'WRANGLER_LOG_PATH=.wrangler/wrangler.log vinext start' } }));
  const site = await discoverProject(siteRoot);
  const unsafeLive = site.targets.find(target => target.packageScript === 'start');
  assert.ok(unsafeLive?.compatibilityWarnings?.some(value => /Windows/i.test(value)));
  assert.equal(unsafeLive.default, false);

  console.log('PASS: package manager and task classification');
  console.log('PASS: stale bare npm and unaccepted detected target are non-executable');
  console.log('PASS: explicit acceptance persists with default across registry reload');
  console.log('PASS: multiword CMD → PowerShell chain and port 8766 detected');
  console.log('PASS: Windows batch launcher quoting preserves paths with spaces');
  console.log('PASS: explicitly managed child service distinguished from detached startup');
  console.log('PASS: Windows-incompatible Live command is warned and not defaulted');
} finally {
  await rm(root, { recursive: true, force: true });
}
