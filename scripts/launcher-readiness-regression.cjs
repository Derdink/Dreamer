const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { createLauncherRuntime } = require('../desktop/launcher-runtime.cjs');
const { inferLauncherReadiness } = require('../desktop/launcher-discovery.cjs');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dreamer-readiness-'));
  const statuses = [], logs = [];
  const runtime = createLauncherRuntime({ onStatus: e => statuses.push(e), onLog: e => logs.push(e) });
  try {
    await fs.mkdir(path.join(root, 'scripts'));
    await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ scripts: { 'dev:lan': 'vite --host 0.0.0.0', build: 'tsc --noEmit && vite build' } }));
    await fs.writeFile(path.join(root, 'Start.cmd'), '@echo off\npowershell.exe -File "%~dp0scripts\\start.ps1"');
    await fs.writeFile(path.join(root, 'scripts', 'start.ps1'), '& npm.cmd run build\n& npm.cmd run dev:lan -- --port $selectedPort --strictPort');
    const readiness = await inferLauncherReadiness(root, { command: 'cmd.exe', scriptPath: path.join(root, 'Start.cmd'), cwd: root });
    assert.equal(readiness?.type, 'vite-output');
    assert.equal(await inferLauncherReadiness(root, { command: 'npm', args: ['run','build'], cwd: root }), null);
    assert.equal(await inferLauncherReadiness(root, { command: 'npm', args: ['run','dev:lan'], cwd: root, manifestVersion: 1 }), null);
    console.log('PASS: read-only chain inference; build-only commands excluded; V1 contract preserved');
    const target = { command: process.execPath, cwd: root, args: ['-e', `
      console.log('Table Planner is starting. DM controls: http://localhost:4173/');
      console.log('build / typecheck still running');
      setTimeout(() => { const server = require('node:http').createServer((q,s)=>s.end('ready')); server.listen(0,'127.0.0.1',()=> {
        console.log('\\x1b[32mVITE v7.0 ready in 100 ms\\x1b[0m');
        const url='http://127.0.0.1:'+server.address().port+'/';
        process.stdout.write('Local: '+url.slice(0,10)); setTimeout(()=>console.log(url.slice(10)),50);
      }); }, 1300);
    `], readiness: { ...readiness, timeoutMs: 5000 }, shutdown: { gracePeriodMs: 0 } };
    const launched = runtime.start('success', target, 's');
    await delay(800);
    assert.equal(runtime.state('success'), 'launching');
    assert(!statuses.some(e => e.status === 'running' || e.status === 'started-unverified'));
    const pid = runtime.processes.get('success').child.pid;
    assert.equal((await runtime.start('success', target, 'duplicate')).status, 'launching');
    assert.equal(runtime.processes.get('success').child.pid, pid);
    assert.equal((await launched).status, 'running');
    assert.equal(statuses.filter(e => e.status === 'running').length, 1);
    await runtime.stop('success');
    assert(!runtime.has('success'));
    console.log('PASS: stays starting past 600 ms; ignores early URL; blocks duplicate; accepts actual Vite ready plus HTTP; stops owned fixture');
    const timeout = await runtime.start('timeout', { ...target, args: ['-e', 'console.log("Starting at http://localhost:4173/");setInterval(()=>{},1000)'], readiness: { ...readiness, timeoutMs: 250 } }, 't');
    assert.equal(timeout.status, 'failed');
    assert(!statuses.some(e => e.id === 'timeout' && e.status === 'running'));
    const failure = await runtime.start('failure', { ...target, args: ['-e', 'console.error("intentional build failure");process.exit(2)'] }, 'f');
    assert.equal(failure.status, 'failed');
    assert(logs.some(e => e.text.includes('intentional build failure')));
    assert(!statuses.some(e => e.id === 'failure' && e.status === 'running'));
    console.log('PASS: timeout and build failure never report running; actual stderr retained');
    const source = await fs.readFile(path.join(__dirname, '../desktop/app.js'), 'utf8');
    const body = source.slice(source.indexOf('const runTarget=async'), source.indexOf(';scene.ondblclick=', source.indexOf('const runTarget=async')));
    let calls = 0, resolveRun;
    const states = new Map(), launch = { state: 'idle', faultMode: 'none', set(s) { this.state = s; } };
    const context = { selectedTarget: 0, a: { id: 'card', targets: [{}] }, runtimeApplicationStates: states, runtimeFaultReasons: new Map(), card: { launch }, dreamer: { run: () => { calls++; return new Promise(r => { resolveRun = r; }); } }, updateBackStatus() {}, syncCardFault() {}, alert() {} };
    vm.createContext(context);
    vm.runInContext(body + ';globalThis.invoke=runTarget;', context);
    const first = context.invoke();
    assert.equal(launch.state, 'launching');
    await context.invoke();
    assert.equal(calls, 1);
    resolveRun({ status: 'running' }); await first;
    states.set('card', 'started-unverified');
    await context.invoke(); assert.equal(calls, 1);
    console.log('PASS: real card handler charges synchronously and blocks repeat double-click during IPC/startup/unverified');
  } finally {
    for (const id of runtime.activeIds()) await runtime.stop(id);
    const real = await fs.realpath(root);
    if (real.startsWith(path.join(os.tmpdir(), 'dreamer-readiness-')))
      await fs.rm(real, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
