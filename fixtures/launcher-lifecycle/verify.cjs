const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { createLauncherRuntime } = require('../../desktop/launcher-runtime.cjs');
const ports = require('../../desktop/port-registry.cjs');
const { detectExternal } = require('../../desktop/external-running.cjs');

const results = [];
async function freePort() { const server = net.createServer(); await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); const port = server.address().port; await new Promise(resolve => server.close(resolve)); return port; }
async function occupy(port) { const server = net.createServer(); await new Promise(resolve => server.listen(port, '127.0.0.1', resolve)); return server; }
async function close(server) { if (server) await new Promise(resolve => server.close(resolve)); }
async function check(name, fn) { try { const details = await fn(); results.push({ name, status: 'passed', details }); } catch (error) { results.push({ name, status: 'failed', error: error.stack || String(error) }); } }

(async () => {
 const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dreamer-launch-fixture-'));
 const script = path.join(root, 'server.cjs'), registry = path.join(root, 'ports.json');
 const source = `const fs=require('fs'),http=require('http');const mode=process.argv[2],marker=process.argv[3];if(mode==='once'&&!fs.existsSync(marker)){fs.writeFileSync(marker,'failed once');console.error('fixture intentional failure');process.exit(7)}const port=Number(process.env.PORT);http.createServer((req,res)=>res.end('ready')).listen(port,'127.0.0.1',()=>console.log('ready '+port));`;
 await fs.writeFile(script, source);
 const app = id => ({ id, name: id, path: root, portServices: [] });
 const target = (id, port, extras = {}) => ({ id, name: id, kind: 'process', command: process.execPath, args: [script], cwd: root, readiness: { type: 'http', url: `http://127.0.0.1:${port}/`, timeoutMs: 4000 }, shutdown: { mode: 'process-tree', gracePeriodMs: 1000 }, ...extras });
 const statuses = [], logs = [], opened = [];
 const runtime = createLauncherRuntime({ onStatus: x => statuses.push(x), onLog: x => logs.push(x), openExternal: async url => opened.push(url) });
 let occupied, external;
 try {
  await check('Failed launch then successful retry of the same target', async () => {
   const port = await freePort(), marker = path.join(root, 'once.txt');
   const chosen = target('retry', port, { args: [script, 'once', marker] });
   const first = await runtime.start('retry', chosen, 'session-1', { command: process.execPath, args: chosen.args, env: { ...process.env, PORT: String(port) } });
   assert.equal(first.status, 'failed'); assert(logs.some(x => x.sessionId === 'session-1' && x.stream === 'stderr' && x.text.includes('fixture intentional failure')));
   const second = await runtime.start('retry', chosen, 'session-2', { command: process.execPath, args: chosen.args, env: { ...process.env, PORT: String(port) } });
   assert.equal(second.status, 'running', JSON.stringify({ second, logs: logs.filter(x => x.sessionId === 'session-2') })); assert(statuses.some(x => x.sessionId === 'session-2' && x.status === 'running'));
   await runtime.stop('retry');
   return 'stderr preserved in first session; second session reached HTTP readiness and stopped';
  });
  await check('External app already running', async () => {
   const port = await freePort();
   external = spawn(process.execPath, [script], { cwd: root, env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
   external.on('error', () => {});
   await new Promise((resolve, reject) => { const timer = setTimeout(() => reject(Error('external fixture did not start')), 4000); external.stdout.once('data', () => { clearTimeout(timer); resolve(); }); external.once('error', reject); });
   const result = await detectExternal(app('external'), target('external', port));
   assert.equal(result.status, 'external-running', JSON.stringify({ result, pid: external.pid }));
   return `verified PID ${result.pid} and build ${result.targetName}`;
  });
  await check('Unrelated service at expected port', async () => {
   const port = await freePort(); occupied = await occupy(port);
   const result = await detectExternal(app('other'), target('other', port, { readiness: { type: 'tcp', host: '127.0.0.1', port, timeoutMs: 4000 } }));
   assert.equal(result.status, 'external-unverified');
   const plan = await ports.prepareTargetPorts(registry, app('fixed'), target('fixed', port));
   assert(plan.conflicts.length); assert(plan.conflicts[0].recommendation);
   return `not attributed; replacement ${plan.conflicts[0].recommendation} offered`;
  });
  await check('Automatic reassignment for an explicit configurable launcher', async () => {
   const original = occupied.address().port;
   const chosen = target('movable', original, { portBinding: { port: original, env: 'PORT' }, openUrl: `http://127.0.0.1:${original}/` });
   const plan = await ports.prepareTargetPorts(registry, app('movable'), chosen);
   assert.equal(plan.reassigned, true); assert.notEqual(plan.selectedPort, original);
   assert.equal(Number(new URL(plan.target.readiness.url).port), plan.selectedPort);
   assert.equal(Number(new URL(plan.target.openUrl).port), plan.selectedPort);
   const started = await runtime.start('movable', plan.target, 'session-movable', { command: process.execPath, args: plan.target.args, env: { ...process.env, PORT: String(plan.selectedPort) } });
   assert.equal(started.status, 'running', JSON.stringify({ started, logs: logs.filter(x => x.sessionId === 'session-movable') })); assert.equal(Number(new URL(opened.at(-1)).port), plan.selectedPort);
   await ports.saveTargetAssignment(registry, app('movable'), chosen, plan.selectedPort);
   assert.equal((await ports.read(registry)).applications.find(x => x.id === 'movable').services.find(x => x.id === 'launcher-movable').assignment, plan.selectedPort);
   await runtime.stop('movable'); ports.releaseTargetPorts('movable');
   return `${original} → ${plan.selectedPort}; readiness, browser URL and saved assignment agree`;
  });
  await check('Fixed-port conflict stays blocked', async () => {
   const original = occupied.address().port;
   const plan = await ports.prepareTargetPorts(registry, app('fixed2'), target('fixed2', original));
   assert(plan.conflicts.length); assert.equal(plan.reassigned, false);
   return plan.conflicts[0].reason;
  });
  await check('Fixed-port toggle overrides a saved movable assignment', async () => {
   const original = occupied.address().port;
   const chosen = target('movable', original, { portBinding: { port: original, env: 'PORT' }, openUrl: `http://127.0.0.1:${original}/` });
   const plan = await ports.prepareTargetPorts(registry, { ...app('movable'), keepFixedPort: true }, chosen);
   assert.equal(plan.reassigned, false);
   assert(plan.conflicts.some(item => item.port === original));
   return `kept ${original} and blocked despite a saved alternative`;
  });
  await check('Two simultaneous launches reserve distinct ports', async () => {
   const original = await freePort(), binding = { port: original, env: 'PORT' };
   const [one, two] = await Promise.all([
    ports.prepareTargetPorts(registry, app('parallel-a'), target('parallel-a', original, { portBinding: binding })),
    ports.prepareTargetPorts(registry, app('parallel-b'), target('parallel-b', original, { portBinding: binding }))
   ]);
   assert.equal(one.conflicts.length, 0); assert.equal(two.conflicts.length, 0);
   assert.notEqual(one.selectedPort, two.selectedPort);
   ports.releaseTargetPorts('parallel-a'); ports.releaseTargetPorts('parallel-b');
   return `${one.selectedPort} and ${two.selectedPort}`;
  });
  await check('Registered assignment conflicts even when the port is idle', async () => {
   const port = await freePort();
   await ports.syncApplication(registry, { ...app('registered'), portServices: [{ id: 'service', service: 'Registered service', port }] });
   const plan = await ports.prepareTargetPorts(registry, app('other-registered'), target('other-registered', port));
   assert(plan.conflicts.some(item => item.reason.includes('registered')));
   return `port ${port} remains reserved for the registered service`;
  });
 } finally {
  if (external && !external.killed) { external.kill(); await new Promise(resolve => { if (external.exitCode !== null) resolve(); else { external.once('close', resolve); setTimeout(resolve, 1500); } }); }
  await close(occupied);
  for (const id of runtime.activeIds()) await runtime.stop(id).catch(() => {});
  await fs.rm(root, { recursive: true, force: true });
 }
 console.log(JSON.stringify(results, null, 2));
 if (results.some(item => item.status !== 'passed')) process.exitCode = 1;
})().catch(error => { console.error(error); process.exitCode = 1; });
