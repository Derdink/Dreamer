import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createLauncherRuntime, resolveInvocation } = require('../desktop/launcher-runtime.cjs');
const batch = 'D:\\Example Project\\Start App.cmd';
const invocation = resolveInvocation('cmd.exe', ['/d', '/s', '/c', `""${batch}""`, '-NoBrowser'], { platform: 'win32', env: process.env });
assert.equal(invocation.args[3], `call "${batch}" -NoBrowser`);
assert.equal(invocation.windowsVerbatimArguments, true);

const directory = await mkdtemp(path.join(os.tmpdir(), 'dreamer-url-ready-'));
let runtime, httpProbe = 0;
try {
  const script = path.join(directory, 'server.cjs');
  const localUrl = 'http://127.0.0.1:4173/';
  await writeFile(script, `console.log('VITE v7.0.0 ready in 20 ms\\n  Local: ${localUrl}');setInterval(()=>{},1000);`);
  const opened = [], logs = [], probeStarted = Date.now();
  runtime = createLauncherRuntime({
    // The restricted test host denies even disposable loopback connects with EACCES.
    // Inject a deterministic probe so parsing, retry and open-after-ready ordering still run.
    requestHttpImpl: async url => { httpProbe++; assert.equal(url,localUrl); await new Promise(resolve=>setTimeout(resolve,30)); return Date.now()-probeStarted>=500; },
    openExternal: async url => { opened.push({ url, at: Date.now() }); },
    onLog: entry => logs.push(entry)
  });
  const startedAt = Date.now();
  const target = { name: 'Controlled web fixture', kind: 'process', command: process.execPath, args: [script], cwd: directory, readiness: { type: 'vite-output', timeoutMs: 5000 }, openUrl: 'http://localhost:4173/', shutdown: { mode: 'process-tree', gracePeriodMs: 1000 } };
  const result = await runtime.start('fixture', target, 'session');
  assert.equal(result.status, 'running', `${JSON.stringify(result)} ${JSON.stringify(logs)}`);
  assert.ok(httpProbe>1,'readiness should repeat until the local web page is ready');
  assert.equal(opened.length, 1);
  assert.equal(opened[0].url,localUrl);
  assert.ok(opened[0].at-startedAt>=450,'browser must not open before successful readiness');
  const stopped = await runtime.stop('fixture');
  assert.equal(stopped.status,'stopped');
  console.log(JSON.stringify({name:'Vite output readiness gates local browser opening',status:'PASS',probes:httpProbe,elapsedMs:opened[0].at-startedAt,actualLoopbackProbe:'UNTESTED (host denied loopback connect with EACCES)'}));
} finally {
  await runtime?.stop('fixture').catch(()=>{});
  await rm(directory, { recursive: true, force: true });
}
