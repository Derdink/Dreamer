const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const path = require('node:path');
const { windowsTool } = require('./windows-tools.cjs');
const run = promisify(execFile);

function endpoint(target) {
  const readiness = target?.readiness;
  if (readiness?.type === 'tcp') return { port: readiness.port, host: readiness.host || '127.0.0.1', type: 'tcp' };
  if (readiness?.type === 'http') {
    try { const url = new URL(readiness.url); if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return null; return { port: Number(url.port || (url.protocol === 'https:' ? 443 : 80)), host: url.hostname, type: 'http', url: url.href }; } catch {}
  }
  return null;
}

function ready(endpoint) {
  return new Promise(resolve => {
    let done = false;
    const finish = value => { if (done) return; done = true; resolve(value); };
    if (endpoint.type === 'tcp') {
      const socket = net.createConnection({ host: endpoint.host, port: endpoint.port });
      socket.setTimeout(1000); socket.once('connect', () => { socket.destroy(); finish(true); }); socket.once('timeout', () => { socket.destroy(); finish(false); }); socket.once('error', () => finish(false));
    } else {
      const transport = endpoint.url.startsWith('https:') ? https : http;
      const request = transport.get(endpoint.url, { timeout: 1200 }, response => { response.resume(); response.once('end', () => finish(response.statusCode >= 200 && response.statusCode < 300)); });
      request.once('timeout', () => request.destroy()); request.once('error', () => finish(false));
    }
  });
}

async function windowsOwner(port) {
  const listing = await run(windowsTool('netstat.exe'), ['-ano', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true, timeout: 3000, maxBuffer: 512 * 1024 }).catch(() => null);
  if (!listing) return null;
  const row = String(listing.stdout).split(/\r?\n/).find(line => {
    const parts = line.trim().split(/\s+/);
    return parts[0] === 'TCP' && parts[3] === 'LISTENING' && Number(parts[1]?.match(/:(\d+)$/)?.[1]) === port;
  });
  const pid = Number(row?.trim().split(/\s+/)[4]);
  if (!Number.isInteger(pid) || pid <= 0) return null;
  const script = `$p=${pid};$rows=@();for($i=0;$i -lt 8 -and $p -gt 0;$i++){ $item=Get-CimInstance Win32_Process -Filter "ProcessId=$p";if(-not $item){break};$rows+=($item|Select-Object ProcessId,ParentProcessId,CommandLine,ExecutablePath);$p=$item.ParentProcessId };ConvertTo-Json -InputObject @($rows) -Compress`;
  const processInfo = await run(windowsTool('powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 3000, maxBuffer: 128 * 1024 }).catch(() => null);
  if (!processInfo) return { pid };
  try { return { pid, chain: JSON.parse(processInfo.stdout) }; } catch { return { pid }; }
}

function ownerMatches(application, target, owner) {
  if (!owner?.pid) return false;
  const root = path.resolve(application.path).toLowerCase();
  const processChain = Array.isArray(owner.chain) ? owner.chain : [owner];
  const markers = [target.scriptPath, target.command, ...(target.args || [])]
    .filter(value => typeof value === 'string' && path.isAbsolute(value) && path.resolve(value).toLowerCase().startsWith(root + path.sep.toLowerCase()))
    .map(value => path.resolve(value).toLowerCase());
  return processChain.some(process => {
    const line = String(process.CommandLine || '').toLowerCase(), executable = String(process.ExecutablePath || '').toLowerCase();
    return markers.some(marker => line.includes(marker) || executable === marker);
  });
}

async function detectExternal(application, target, ownerLookup = windowsOwner) {
  if (target?.kind === 'hosted') return { status: 'not-running' };
  const check = endpoint(target);
  if (!check || !Number.isInteger(check.port)) return { status: 'unverified', reason: 'This launcher has no network readiness check suitable for external process verification.' };
  if (!await ready(check)) return { status: 'not-running' };
  const owner = process.platform === 'win32' ? await ownerLookup(check.port) : null;
  if (ownerMatches(application, target, owner)) return { status: 'external-running', targetId: target.id, targetName: target.name, pid: owner.pid, port: check.port };
  return { status: 'external-unverified', targetId: target.id, port: check.port, reason: `Readiness responded on port ${check.port}, but the responding process could not be attributed to ${application.name} (${target.name}).` };
}

module.exports = { detectExternal, endpoint, ownerMatches };
