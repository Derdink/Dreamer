import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { prepareShellFixture } from './verification-package.mjs';

const root = process.cwd();
const electronExe = process.env.DREAMER_ACCEPTANCE_ELECTRON ? path.resolve(process.env.DREAMER_ACCEPTANCE_ELECTRON) : path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const evidenceRoot = path.join(root, 'fixtures', 'security', 'diagnostics');
const minimalDir = path.join(evidenceRoot, 'minimal');
const packagedMinimal = path.join(evidenceRoot, 'minimal-package', 'win-unpacked', 'Dreamer Electron Control.exe');
const packagedDreamer = process.env.DREAMER_ACCEPTANCE_PACKAGED_EXE || path.join(root,'dist','win-unpacked','Dreamer.exe');
await fs.mkdir(evidenceRoot, { recursive: true });

async function run(name, executable, args, cwd, extraEnv = {}, timeoutMs = 9000) {
  const caseDir = path.join(evidenceRoot, 'runs', name);
  await fs.rm(caseDir, { recursive: true, force: true });
  await fs.mkdir(caseDir, { recursive: true });
  const checkpoint = path.join(caseDir, 'main-checkpoints.log');
  const chromeLog = path.join(caseDir, 'chromium.log');
  const profile = path.join(caseDir, 'profile');
  await fs.mkdir(profile, { recursive: true });
  const env = { ...process.env, ...extraEnv, DREAMER_DIAGNOSTIC_VISIBLE: '0', DREAMER_DIAGNOSTIC_CHECKPOINT: checkpoint };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(executable, [...args, `--user-data-dir=${profile}`, '--enable-logging=file', `--log-file=${chromeLog}`], {
    cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
  });
  let stdout = '', stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', chunk => { stdout = (stdout + chunk).slice(-12000); });
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-12000); });
  const outcome = await new Promise(resolve => {
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; try { child.kill(); } catch {} }, timeoutMs);
    child.once('error', error => { clearTimeout(timer); resolve({ error: error.message, timedOut }); });
    child.once('exit', (code, signal) => { clearTimeout(timer); resolve({ exitCode: code, signal, timedOut }); });
  });
  const readMaybe = async file => await fs.readFile(file, 'utf8').catch(() => '');
  const checkpoints = await readMaybe(checkpoint);
  const chromium = await readMaybe(chromeLog);
  const result = {
    name, executable, args, cwd, profile,
    exitCode: outcome.exitCode ?? null, signal: outcome.signal ?? null, timedOut: outcome.timedOut === true,
    spawnError: outcome.error ?? null,
    checkpointFile: checkpoint, checkpoints,
    chromiumLog: chromeLog, chromiumLogTail: chromium.slice(-12000),
    stdoutTail: stdout.slice(-12000), stderrTail: stderr.slice(-12000),
  };
  await fs.writeFile(path.join(caseDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
  return result;
}

const results = [];
results.push(await run('minimal-unpackaged-normal', electronExe, [minimalDir], root));
results.push(await run('minimal-unpackaged-disable-gpu', electronExe, [minimalDir, '--disable-gpu'], root));
results.push(await run('minimal-unpackaged-temp-working-directory', electronExe, [minimalDir], process.env.TEMP || root));
await prepareShellFixture(path.join(root, 'fixtures', 'living-light-performance'));
results.push(await run('dreamer-unpackaged', electronExe, [root, '--dreamer-performance-shell-hidden'], root, {}, 30000));
results.push(await run('minimal-packaged', packagedMinimal, [], path.dirname(packagedMinimal)));
await prepareShellFixture(path.join(path.dirname(packagedDreamer),'dreamer-security-fixtures','living-light-performance'));
results.push(await run('dreamer-packaged-direct', packagedDreamer, ['--dreamer-performance-shell-hidden'], path.dirname(packagedDreamer), {}, 30000));
const excludedSandboxCases = [
  { name: 'minimal-unpackaged-no-sandbox', status: 'UNTESTED', reason: 'Sandbox protections must remain enabled during acceptance.' },
  { name: 'minimal-unpackaged-renderer-sandbox-disabled', status: 'UNTESTED', reason: 'Renderer sandbox protections must remain enabled during acceptance.' },
  { name: 'minimal-unpackaged-all-sandbox-disabled', status: 'UNTESTED', reason: 'Sandbox protections must remain enabled during acceptance.' },
];
await fs.writeFile(path.join(evidenceRoot, 'startup-matrix-2026-12-14.json'), `${JSON.stringify({ generatedAt: new Date().toISOString(), electron: '45.7.0', results, excludedSandboxCases }, null, 2)}\n`);
for (const item of excludedSandboxCases) console.log('__STARTUP_MATRIX_UNTESTED__'+JSON.stringify(item));
const passed = result => !result.spawnError && !result.timedOut && result.exitCode===0 && (result.name.startsWith('minimal-') ? result.checkpoints.includes('renderer-ready') : result.stdoutTail.includes('__DREAMER_SHELL_RESULT__') && !/__DREAMER_SHELL_ERROR__/.test(result.stderrTail) && !/Uncaught (?:TypeError|ReferenceError)|'uVariation' : undeclared identifier/.test(result.chromiumLogTail));
for (const result of results.filter(r => /Error occurred in handler for 'app:info'/.test(r.stderrTail))) {
  console.warn('__STARTUP_MATRIX_WARNING__'+JSON.stringify({name:result.name,issue:'Application build-info IPC failed; startup itself completed. Review packaged ASAR hashing.'}));
}
for(const result of results)console.log('__STARTUP_MATRIX__'+JSON.stringify({name:result.name,status:passed(result)?'PASS':'FAIL',detail:JSON.stringify({exitCode:result.exitCode,timedOut:result.timedOut,checkpoint:result.checkpoints.split(/\r?\n/).filter(Boolean).map(line=>line.split(' ')[1]),hasShellResult:result.stdoutTail.includes('__DREAMER_SHELL_RESULT__')})}));
console.log(JSON.stringify(results.map(({ name, exitCode, signal, timedOut, spawnError, checkpoints, chromiumLogTail, stdoutTail, stderrTail, profile }) => ({ name, exitCode, signal, timedOut, spawnError, checkpointStages: checkpoints.split(/\r?\n/).filter(Boolean).map(line => line.split(' ')[1]), chromiumLogTail: chromiumLogTail.slice(-1500), stdoutTail, stderrTail, profile })), null, 2));
const failures=results.filter(result=>!passed(result));
if(failures.length){console.error(`Startup matrix failed: ${failures.map(item=>`${item.name} (${item.timedOut?'timeout':item.exitCode??item.spawnError})`).join(', ')}`);process.exitCode=1;}
