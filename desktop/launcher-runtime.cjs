const { spawn, spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const net = require('node:net');
const http = require('node:http');
const https = require('node:https');
const { createHash } = require('node:crypto');
const { windowsTool } = require('./windows-tools.cjs');

function resolveNodeShim(shim, args, env) {
  let source;
  try { source = fs.readFileSync(shim, 'utf8'); }
  catch (error) { throw new Error(`Could not inspect command shim ${shim}: ${error.message}`); }
  const directory = path.dirname(shim) + path.sep;
  const shimHash = createHash('sha256').update(source).digest('hex');
  const variables = new Map();
  for (const line of source.split(/\r?\n/)) {
    const set = /^\s*SET\s+(?:"([A-Za-z_][\w]*)=([^"]*)"|([A-Za-z_][\w]*)=([^\r\n]*))/i.exec(line);
    if (set) {
      const key = (set[1] || set[3]).toLowerCase(), values = variables.get(key) || [];
      values.push((set[2] ?? set[4] ?? '').trim().replace(/^"|"$/g, ''));
      variables.set(key, values);
    }
  }
  const expand = (value, depth = 0) => {
    if (depth > 12) return [];
    const result = value.replace(/%~dp0/gi, directory);
    const reference = /%([A-Za-z_][\w]*)%/.exec(result);
    if (!reference) return [result];
    const options = variables.get(reference[1].toLowerCase()) || (env[reference[1]] ? [env[reference[1]]] : []);
    if (!options.length) return [result];
    return options.flatMap(option => expand(result.replace(reference[0], option), depth + 1));
  };
  const invocations = source.split(/\r?\n/).filter(line => /%\*/.test(line));
  const candidates = [];
  for (const line of invocations) {
    const quoted = [...line.matchAll(/"([^"]+)"/g)].map(match => match[1]);
    for (const token of quoted.reverse()) {
      for (const expanded of expand(token)) if (/\.(?:mjs|cjs|js|exe)$/i.test(expanded)) candidates.push(expanded);
    }
  }
  for (const token of candidates) {
    let resolved = path.normalize(token);
    if (!path.isAbsolute(resolved)) resolved = path.resolve(directory, resolved);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) continue;
    if (/\.exe$/i.test(resolved)) return { command: resolved, args: [...args], shimPath: shim, shimHash };
    if (/\.(?:mjs|cjs|js)$/i.test(resolved)) {
      let node = null;
      const adjacentNode = path.join(path.dirname(shim), 'node.exe');
      if (fs.existsSync(adjacentNode)) node = adjacentNode;
      if (!node) {
        let result;
        try { result = spawnSync(windowsTool('where.exe', env), ['node'], { encoding: 'utf8', windowsHide: true, env, shell: false, timeout: 3000, maxBuffer: 32768 }); } catch {}
        node = (result?.stdout || '').split(/\r?\n/).map(value => value.trim()).find(value => /\.exe$/i.test(value) && fs.existsSync(value)) || null;
      }
      if (!node) throw new Error(`Could not find node.exe for the Windows command shim ${path.basename(shim)}.`);
      return { command: node, args: [resolved, ...args], shimPath: shim, shimHash };
    }
  }
  throw new Error(`The Windows command shim ${path.basename(shim)} is not a recognized Node or native executable shim. It was not executed through a shell.`);
}

function resolveInvocation(command, args, { platform, env }) {
  if (platform !== 'win32') return { command, args };
  let resolved = command;
  let resolvedArgs = [...args];
  // Discovery stores batch launchers as cmd /d /s /c ""absolute path"".
  // Node's normal Windows argv quoting escapes these quotes for cmd.exe,
  // which then parses the script path incorrectly. Pass a literal `call`
  // command line only for this narrow, generated batch-file form.
  if (/(?:^|[\\/])cmd(?:\.exe)?$/i.test(command) && (resolvedArgs.length === 4 || (resolvedArgs.length === 5 && /^-NoBrowser$/i.test(resolvedArgs[4]))) &&
      resolvedArgs[0] === '/d' && resolvedArgs[1] === '/s' && resolvedArgs[2] === '/c') {
    const match = /^""([^"\r\n]+?\.(?:bat|cmd))""$/i.exec(resolvedArgs[3]);
    if (match && path.win32.isAbsolute(match[1])) {
      if (match[1].includes('%')) throw new Error('Windows batch launcher paths containing % cannot be passed safely to cmd.exe.');
      return { command: windowsTool('cmd.exe', env), args: ['/d', '/s', '/c', `call "${match[1]}"${resolvedArgs.length === 5 ? ' -NoBrowser' : ''}`], windowsVerbatimArguments: true };
    }
  }
  if (!/[/\\]/.test(command) && !/\.(?:cmd|bat)$/i.test(command)) {
    let result;
    try { result = spawnSync(windowsTool('where.exe', env), [command], { encoding: 'utf8', windowsHide: true, env, shell: false, timeout: 3000, maxBuffer: 32768 }); } catch {}
    const paths = (result?.stdout || '').split(/\r?\n/).map(value => value.trim()).filter(Boolean);
    const shim = paths.find(value => /\.(?:cmd|bat)$/i.test(value));
    const executable = paths.find(value => /\.exe$/i.test(value));
    if (shim) resolved = shim;
    else if (executable) resolved = executable;
  }
  if (/\.(?:cmd|bat)$/i.test(resolved)) return resolveNodeShim(resolved, resolvedArgs, env);
  return { command: resolved, args: resolvedArgs };
}

function isLoopbackUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && ['localhost', '127.0.0.1', '[::1]', '::1'].includes(url.hostname.toLowerCase());
  } catch { return false; }
}

function requestHttp(url, timeoutMs) {
  return new Promise(resolve => {
    const parsed = new URL(url);
    const transport = parsed.protocol === 'https:' ? https : http;
    let request;
    try {
      request = transport.get(parsed, { timeout: timeoutMs, headers: { connection: 'close' } }, response => {
        const status = response.statusCode || 0;
        response.resume();
        response.on('end', () => resolve(status >= 200 && status < 300));
        response.on('error', () => resolve(false));
      });
      request.on('timeout', () => request.destroy());
      request.on('error', () => resolve(false));
    } catch { resolve(false); }
  });
}

function probeTcp(host, port, timeoutMs) {
  return new Promise(resolve => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = result => { if (settled) return; settled = true; socket.destroy(); resolve(result); };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

function delay(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
function processGroupExists(pid) { try { process.kill(-pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } }

function createLauncherRuntime({ platform = process.platform, env = process.env, spawnImpl = spawn, onLog = () => {}, onStatus = () => {}, openExternal = async () => {}, requestHttpImpl = requestHttp } = {}) {
  const processes = new Map();

  function log(record, stream, text, level) {
    onLog({ id: record.id, sessionId: record.sessionId, stream, text: String(text), ...(level ? { level } : {}) });
  }

  function status(record, value, details = {}) {
    onStatus({ id: record.id, sessionId: record.sessionId, status: value, ...details });
  }

  function remove(record) {
    if (processes.get(record.id) === record) processes.delete(record.id);
  }

  async function cleanOrphanedGroup(record) {
    if (platform === 'win32' || !record.child?.pid || !processGroupExists(record.child.pid)) return;
    log(record, 'event', 'Root process exited; shutting down remaining owned process-group members.', 'warning');
    try { process.kill(-record.child.pid, 'SIGTERM'); } catch (error) { if (error.code !== 'ESRCH') log(record, 'event', `Orphan cleanup signal failed: ${error.message}`, 'warning'); }
    const grace = Number.isInteger(record.target.shutdown?.gracePeriodMs) ? record.target.shutdown.gracePeriodMs : 8000;
    const until = Date.now() + grace;
    while (Date.now() < until && processGroupExists(record.child.pid)) await delay(100);
    if (processGroupExists(record.child.pid)) {
      try { process.kill(-record.child.pid, 'SIGKILL'); log(record, 'event', 'Grace period expired; terminated remaining owned process-group members.'); }
      catch (error) { if (error.code !== 'ESRCH') log(record, 'event', `Orphan process-group termination failed: ${error.message}`, 'error'); }
    }
  }

  function finalize(record, code, signal) {
    if (record.terminalSent) return;
    record.terminalSent = true;
    remove(record);
    const details = { code, signal };
    if (record.failureReason) {
      log(record, 'event', record.failureReason, 'error');
      status(record, record.failureState || 'failed', { ...details, error: record.failureReason });
    } else if (record.expectedStop) {
      log(record, 'event', record.forcedTermination
        ? `Shutdown completed after forced termination${code === null ? '' : ` (process exit code ${code})`}.`
        : `Shutdown completed${code === null ? '' : ` with exit code ${code}`}.`);
      status(record, 'stopped', details);
    } else if (!record.ready && !record.unverified) {
      const error = `Process exited before readiness (exit ${code === null ? 'unknown' : code}${signal ? `, ${signal}` : ''}).`;
      log(record, 'event', error, 'error');
      status(record, 'failed', { ...details, error });
    } else if (code !== 0) {
      const error = `Application exited unexpectedly with code ${code === null ? 'unknown' : code}${signal ? ` (${signal})` : ''}.`;
      log(record, 'event', error, 'error');
      status(record, 'failed', { ...details, error });
    } else {
      log(record, 'event', 'Application exited.');
      status(record, 'stopped', details);
    }
  }

  function terminateOwned(record, force = false) {
    if (!record.child || record.closed || !record.child.pid) return Promise.resolve(true);
    return new Promise(resolve => {
      let killer;
      const args = ['/pid', String(record.child.pid), '/t', ...(force ? ['/f'] : [])];
      const windowsRoot = env.SystemRoot || env.WINDIR || process.env.SystemRoot || process.env.WINDIR;
      const executable = windowsRoot ? path.win32.join(windowsRoot, 'System32', 'taskkill.exe') : 'taskkill.exe';
      try {
        killer = spawnImpl(executable, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env });
      } catch (error) {
        log(record, 'event', `Could not request process-tree ${force ? 'termination' : 'shutdown'}: ${error.message}`, 'warning');
        resolve(false);
        return;
      }
      let done = false;
      let stdout = '';
      let stderr = '';
      const finish = success => { if (done) return; done = true; resolve(success); };
      killer.stdout?.on('data', chunk => { stdout = (stdout + String(chunk)).slice(-4096); });
      killer.stderr?.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-4096); });
      killer.on('error', error => {
        log(record, 'event', `Process-tree control failed: ${error.message}`, 'warning');
        finish(false);
      });
      killer.on('close', code => {
        if (code !== 0 && !record.closed) {
          const detail = stderr.trim() || stdout.trim();
          log(record, 'event', `taskkill exited with code ${code}${detail ? `: ${detail}` : ''}.`, 'warning');
          if (/can only be terminated forcefully/i.test(detail)) record.taskkillForceRequired = true;
          // If Windows cannot enumerate the process tree, still terminate only the exact child Dreamer spawned.
          if (force && record.child && !record.closed) {
            try { record.child.kill(); log(record, 'event', 'Sent a final termination signal to Dreamer’s owned root process.', 'warning'); }
            catch (error) { log(record, 'event', `Owned root process termination failed: ${error.message}`, 'error'); }
          }
        }
        finish(code === 0 || record.closed);
      });
    });
  }

  async function stop(id) {
    const record = processes.get(id);
    if (!record) return { status: 'stopped' };
    if (record.stopPromise) return record.stopPromise;
    if (record.terminationUnconfirmed) {
      record.terminalSent = false;
      record.failureReason = '';
      record.terminationUnconfirmed = false;
    }
    record.expectedStop = true;
    record.stopPromise = (async () => {
      status(record, 'stopping');
      log(record, 'event', 'Graceful process-tree shutdown requested.');
      let gracefulTreeRequest = true;
      if (platform === 'win32') gracefulTreeRequest = await terminateOwned(record, false);
      else if (!record.closed && record.child.pid) {
        try { process.kill(-record.child.pid, 'SIGTERM'); }
        catch (error) { if (error.code !== 'ESRCH') log(record, 'event', `Graceful shutdown signal failed: ${error.message}`, 'warning'); }
      }
      const grace = Number.isInteger(record.target.shutdown?.gracePeriodMs) ? record.target.shutdown.gracePeriodMs : 8000;
      if (platform === 'win32') {
        const waitForGracefulClose = record.taskkillForceRequired ? 0 : gracefulTreeRequest ? grace : 250;
        await Promise.race([record.closedPromise, delay(waitForGracefulClose)]);
      }
      else {
        const until = Date.now() + grace;
        while (Date.now() < until && (!record.closed || processGroupExists(record.child.pid))) await delay(100);
      }
      const ownedProcessesRemain = platform === 'win32' ? !record.closed : !record.closed || processGroupExists(record.child.pid);
      if (ownedProcessesRemain) {
        record.forcedTermination = true;
        if (platform === 'win32' && record.taskkillForceRequired) {
          log(record, 'event', 'Windows requires forceful termination for this console process tree; terminating Dreamer-owned processes.');
        } else if (platform === 'win32' && !gracefulTreeRequest) {
          log(record, 'event', 'Graceful process-tree shutdown was rejected; terminating the Dreamer-owned tree.');
        } else {
          log(record, 'event', 'Grace period expired; terminating the owned process tree.');
        }
        if (platform === 'win32') await terminateOwned(record, true);
        else if (record.child.pid && processGroupExists(record.child.pid)) {
          try { process.kill(-record.child.pid, 'SIGKILL'); }
          catch (error) { if (error.code !== 'ESRCH') log(record, 'event', `Forced process-tree termination failed: ${error.message}`, 'error'); }
        }
        if (platform === 'win32') await Promise.race([record.closedPromise, delay(3000)]);
        else { const until = Date.now() + 3000; while (Date.now() < until && (!record.closed || processGroupExists(record.child.pid))) await delay(100); }
      }
      const stillOwnedProcesses = platform === 'win32' ? !record.closed : !record.closed || processGroupExists(record.child.pid);
      if (stillOwnedProcesses) {
        record.failureReason = 'Dreamer could not confirm that the owned process exited after shutdown.';
        record.terminalSent = true;
        record.terminationUnconfirmed = true;
        status(record, 'failed', { code: null, error: record.failureReason });
        record.stopPromise = null;
      }
      return { status: record.closed ? 'stopped' : 'error' };
    })();
    return record.stopPromise;
  }

  function onClose(record, code, signal) {
    record.closed = true;
    record.exitCode = code;
    record.exitSignal = signal;
    remove(record);
    record.resolveClosed();
    finalize(record, code, signal);
    if (!record.expectedStop && platform !== 'win32') void cleanOrphanedGroup(record);
  }

  async function waitReady(record) {
    const readiness = record.target.readiness;
    if (!readiness) {
      await Promise.race([delay(600), record.closedPromise]);
      if (record.closed) throw new Error(`Process exited before it could be verified (exit ${record.exitCode === null ? 'unknown' : record.exitCode}).`);
      return 'unverified';
    }
    const timeoutMs = Number.isInteger(readiness.timeoutMs) ? readiness.timeoutMs : 30000;
    const deadline = Date.now() + timeoutMs;
    const ready = async () => {
      if (readiness.type === 'stdout') return record.stdoutText.includes(readiness.contains);
      if (readiness.type === 'vite-output') {
        const output = record.stdoutText.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
        const banner = /\bVITE\b[^\r\n]*\bready in\b/i.exec(output);
        if (!banner) { record.readinessDiagnostics = 'Waiting for Vite ready output.'; return false; }
        const local = /\bLocal:\s*(https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\/[^\s]*)/i.exec(output.slice(banner.index));
        if (!local) { record.readinessDiagnostics = 'Vite reported ready without a local browser URL.'; return false; }
        if (!isLoopbackUrl(local[1])) { record.readinessDiagnostics = 'Vite reported a non-loopback URL; Dreamer will not open it automatically.'; return false; }
        record.readinessDiagnostics = `Waiting for ${local[1]} to return a successful HTTP response.`;
        if (await requestHttpImpl(local[1], 1500)) { record.readyUrl = local[1]; record.readinessDiagnostics = ''; return true; }
        return false;
      }
      if (readiness.type === 'process') {
        const stableFor = readiness.stableForMs;
        await Promise.race([delay(stableFor), record.closedPromise]);
        return !record.closed;
      }
      if (readiness.type === 'http') {
        if (!isLoopbackUrl(readiness.url)) throw new Error('HTTP readiness URL must use loopback HTTP(S).');
        return requestHttpImpl(readiness.url, Math.min(2000, timeoutMs));
      }
      if (readiness.type === 'tcp') {
        if (!['localhost', '127.0.0.1', '::1'].includes(readiness.host)) throw new Error('TCP readiness host must be loopback.');
        return probeTcp(readiness.host, readiness.port, Math.min(1500, timeoutMs));
      }
      throw new Error(`Unsupported readiness type: ${String(readiness.type)}`);
    };
    while (!record.closed && !record.spawnError && Date.now() <= deadline) {
      if (await ready()) return;
      await delay(Math.min(200, Math.max(0, deadline - Date.now())));
    }
    if (record.spawnError) throw record.spawnError;
    if (record.closed) throw new Error(`Process exited before readiness (exit ${record.exitCode === null ? 'unknown' : record.exitCode}${record.exitSignal ? `, ${record.exitSignal}` : ''}).`);
    throw new Error(`Readiness check timed out after ${timeoutMs} ms (${readiness.type})${record.readinessDiagnostics ? `: ${record.readinessDiagnostics}` : '.'}`);
  }

  async function start(id, target, sessionId, preparedInvocation = null) {
    if (processes.has(id)) return { status: state(id) };
    const isHosted = target.kind === 'hosted' || (!target.kind && target.url);
    if (isHosted) {
      const record = { id, sessionId, target };
      try {
        const url = new URL(target.url);
        if (url.username || url.password || !(url.protocol === 'https:' || url.protocol === 'http:' && isLoopbackUrl(url.href))) throw new Error('Hosted target must use HTTPS or local loopback HTTP without embedded credentials.');
        await openExternal(url.href);
        log(record, 'event', 'Hosted URL opened in the default browser. Dreamer does not own or monitor the hosted application.');
        status(record, 'opened', { code: null });
        return { status: 'opened' };
      } catch (error) {
        log(record, 'stderr', `Could not open hosted URL: ${error.message}`, 'error');
        status(record, 'error', { code: null, error: error.message });
        return { status: 'error', error: error.message };
      }
    }
    if (typeof target.command !== 'string' || !target.command.trim()) {
      const record = { id, sessionId, target };
      const error = 'No launch command configured.';
      log(record, 'stderr', error, 'error'); status(record, 'error', { code: null, error });
      return { status: 'error', error };
    }
    if (target.openUrl !== undefined) {
      if (!isLoopbackUrl(target.openUrl)) {
        const record = { id, sessionId, target }; const error = 'openUrl must be a local loopback HTTP(S) URL.';
        log(record, 'stderr', error, 'error'); status(record, 'error', { code: null, error }); return { status: 'error', error };
      }
      if (target.readiness?.type !== 'vite-output' && (target.readiness?.type !== 'http' || !isLoopbackUrl(target.readiness.url) || new URL(target.openUrl).origin !== new URL(target.readiness.url).origin)) {
        const record = { id, sessionId, target }; const error = 'openUrl requires HTTP readiness on the same local origin or verified Vite output.';
        log(record, 'stderr', error, 'error'); status(record, 'error', { code: null, error }); return { status: 'error', error };
      }
    }
    const invocation = preparedInvocation || resolveInvocation(target.command, Array.isArray(target.args) ? target.args : [], { platform, env });
    const options = { cwd: target.cwd, shell: false, windowsHide: true, env: invocation.env || env, stdio: ['ignore', 'pipe', 'pipe'], detached: platform !== 'win32', ...(invocation.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}) };
    let child;
    const earlyRecord = { id, sessionId, target };
    try { child = spawnImpl(invocation.command, invocation.args, options); }
    catch (error) { log(earlyRecord, 'stderr', `Launcher spawn error: ${error.message}`, 'error'); status(earlyRecord, 'error', { code: null, error: error.message }); return { status: 'error', error: error.message }; }
    let resolveClosed;
    const record = { id, sessionId, target, child, spawned: false, spawnError: null, ready: false, closed: false, stdoutText: '', stderrText: '', failureReason: '', expectedStop: false, terminalSent: false, stopPromise: null, resolveClosed: null, rejectSpawn: null };
    record.closedPromise = new Promise(resolve => { resolveClosed = resolve; });
    record.resolveClosed = resolveClosed;
    // Install all child listeners before yielding to any asynchronous readiness work.
    processes.set(id, record);
    child.on('error', error => {
      record.spawnError = error;
      record.failureReason = error.message;
      if (['ENOENT','EACCES','EPERM'].includes(error.code)) record.failureState = 'blocked';
      log(record, 'stderr', `Launcher spawn error: ${error.message}`, 'error');
      if (!record.closed) { record.closed = true; record.resolveClosed(); remove(record); }
      finalize(record, null, null);
    });
    child.on('spawn', () => {
      record.spawned = true;
      log(record, 'event', `Process started (PID ${child.pid}). Waiting for ${target.readiness?.type || 'spawn'} readiness.`);
      // A process may have emitted its error already; the promise settles only once.
    });
    child.stdout?.on('data', chunk => {
      const text = String(chunk);
      record.stdoutText = (record.stdoutText + text).slice(-65536);
      log(record, 'stdout', text);
    });
    child.stderr?.on('data', chunk => {
      const text = String(chunk);
      record.stderrText = (record.stderrText + text).slice(-65536);
      log(record, 'stderr', text);
    });
    child.on('close', (code, signal) => onClose(record, code, signal));
    // Node emits spawn asynchronously, so listeners below are installed before the current turn yields.
    const spawned = new Promise((resolve, reject) => {
      if (record.spawned) resolve();
      else {
        const onSpawn = () => { cleanup(); resolve(); };
        const onError = error => { cleanup(); reject(error); };
        const onClose = (code, signal) => { cleanup(); reject(new Error(`Process exited before spawn (exit ${code}${signal ? `, ${signal}` : ''}).`)); };
        const cleanup = () => { child.removeListener('spawn', onSpawn); child.removeListener('error', onError); child.removeListener('close', onClose); };
        child.once('spawn', onSpawn); child.once('error', onError); child.once('close', onClose);
      }
    });
    status(record, 'launching');
    try {
      await spawned;
      const readinessResult = await waitReady(record);
      if (record.closed) throw new Error('Application exited before readiness completed.');
      record.ready = readinessResult !== 'unverified';
      if (record.ready) {
        log(record, 'event', `Readiness check passed (${target.readiness.type}).`);
        status(record, 'running', { code: null });
      } else {
        record.unverified = true;
        log(record, 'event', 'Process remains active, but no application readiness check is configured. Status: Started, unverified.', 'warning');
        status(record, 'started-unverified', { code: null });
      }
      if (target.openUrl !== undefined && record.ready) {
        try {
          const configuredUrl = new URL(target.openUrl);
          const browserUrl = target.readiness?.type === 'vite-output'
            ? new URL(`${configuredUrl.pathname}${configuredUrl.search}${configuredUrl.hash}`, record.readyUrl).href
            : target.openUrl;
          if (!isLoopbackUrl(browserUrl)) throw new Error('Vite did not report a verified local browser URL.');
          await openExternal(browserUrl);
          log(record, 'event', 'Local application URL opened in the default browser.');
        } catch (error) {
          log(record, 'stderr', `Application is ready, but openUrl could not be opened: ${error.message}`, 'error');
        }
      }
      return { status: record.ready ? 'running' : 'started-unverified', pid: child.pid };
    } catch (error) {
      if (record.spawnError) error = record.spawnError;
      if (!record.failureReason) record.failureReason = error.message;
      if (record.spawnError && ['ENOENT','EACCES','EPERM'].includes(record.spawnError.code)) record.failureState = 'blocked';
      if (!record.closed) {
        log(record, 'event', `Startup failed: ${error.message}`, 'error');
        await stop(id);
      } else {
        finalize(record, record.exitCode ?? null, record.exitSignal ?? null);
      }
      return { status: record.failureState || 'failed', error: error.message, code: record.exitCode ?? null };
    }
  }

  function state(id) {
    const record = processes.get(id);
    return !record ? 'stopped' : record.expectedStop ? 'stopping' : record.ready ? 'running' : record.unverified ? 'started-unverified' : 'launching';
  }
  return { start, stop, state, has: id => processes.has(id), activeIds: () => [...processes.keys()], processes };
}

module.exports = { createLauncherRuntime, resolveInvocation, isLoopbackUrl };
