const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { discoverDirectory } = require('./launcher-manifest.cjs');

const now = () => new Date().toISOString();
const scriptExt = /\.(bat|cmd|ps1|sh)$/i;
const excluded = /(?:^|[:._-])(?:install|uninstall|setup|build|compile|typecheck|checks?|validate|validation|tests?|lint|format|migrate|migration|deploy|publish|release|generate|generation|artworks?|import|docs|storybook)(?:$|[:._-])/i;
const packageManagers = new Set(['npm', 'pnpm', 'yarn', 'bun']);

async function readOptional(file, max = 128 * 1024) {
  try {
    const stat = await fs.lstat(file);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > max) return '';
    return await fs.readFile(file, 'utf8');
  }
  catch (error) { if (error.code === 'ENOENT') return ''; throw error; }
}

function target(id, name, stage, command, args, cwd, source, extra = {}) {
  return { id, name, stage, kind: 'process', command, args, cwd, default: false, discoverySource: source, readiness: null, shutdown: { mode: 'process-tree', gracePeriodMs: 8000 }, ...extra };
}

function detectPackageManager(pkg, fileNames = []) {
  const declared = /^\s*(npm|pnpm|yarn|bun)(?:@|$)/i.exec(String(pkg?.packageManager || ''))?.[1]?.toLowerCase();
  if (declared) return declared;
  const names = new Set(fileNames.map(name => path.basename(name).toLowerCase()));
  if (names.has('pnpm-lock.yaml')) return 'pnpm';
  if (names.has('yarn.lock')) return 'yarn';
  if (names.has('bun.lock') || names.has('bun.lockb')) return 'bun';
  return 'npm';
}

function classifyScript(name, command = '', source = '') {
  const n = String(name || '').toLowerCase(), c = String(command || '');
  if (excluded.test(n) || /(?:^|[;&|\s])(?:tsc\s+--noEmit|eslint\b|vitest\b|jest\b|playwright\b|drizzle-kit\s+generate|import-artwork|validate:artifact)/i.test(c)) return null;
  if (n.includes(':') && !/^(?:start:(?:dev|development|beta|preview|prod|production)|dev:(?:lan|desktop))$/.test(n)) return null;
  if (/(?:^|[:._-])(?:dev|development)(?:$|[:._-])/i.test(n) || /\b(?:vite|next|nuxt|astro|webpack|wrangler|vinext)\s+dev\b/i.test(c) || /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?dev\b/i.test(c)) return 'development';
  if (/(?:^|[:._-])beta(?:$|[:._-])/i.test(n) || /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?beta\b/i.test(c)) return 'beta';
  if (/^(?:preview|start:preview)$/.test(n) || /\bvite\s+preview\b/i.test(c)) return 'development';
  if (/^(?:start|serve|start:prod|start:production|prod|production)$/.test(n)) return 'live';
  if (/\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:start|serve)(?:\s|$)/i.test(c) || /(?:^|\s)(?:node|python(?:3(?:\.\d+)?)?|dotnet|java|go|cargo)\s+(?:run|dist\/|apps\/)/i.test(c)) return 'live';
  if (source.includes('documentation') && /\b(?:serve|start|run)\b/i.test(c)) return 'development';
  return null;
}

function scriptFacts(text) {
  const value = String(text || ''), runtimeRequirements = [], optionalRuntimeRequirements = [], ports = [];
  const portRanges = [];
  const prerequisites = [];
  const compatibilityWarnings = [];
  if (/^\s*(?:set\s+)?[A-Z_][A-Z0-9_]*\s*=\s*[^\r\n]+\s+(?:node|npm|pnpm|yarn|bun|vinext|vite|next|python|dotnet)\b/im.test(value)) compatibilityWarnings.push('Uses POSIX-style inline environment assignment; Windows cmd/npm script execution may reject it.');
  for (const match of value.matchAll(/(?:Node(?:\.js)?|node)\s*(?:version\s*)?(?:[><=~^]+\s*)?v?(\d{1,2}(?:\.\d+){0,2})(?:\s*(?:or newer|\+|minimum))?/gi)) { const requirement=`Node.js ${match[1]}`;(/(?:prefer|optional|when present|if available)/i.test(match[0]))?optionalRuntimeRequirements.push(requirement):runtimeRequirements.push(requirement); }
  for (const match of value.matchAll(/Python(?:\s+version)?\s+(\d+\.\d+(?:\.\d+)?)/gi)) { const line=value.slice(value.lastIndexOf('\n',match.index)+1,value.indexOf('\n',match.index)<0?value.length:value.indexOf('\n',match.index));const requirement=`Python ${match[1]}`;(/(?:prefer|optional|when present|if available)/i.test(line))?optionalRuntimeRequirements.push(requirement):runtimeRequirements.push(requirement); }
  for (const match of value.matchAll(/(?:if\s+not\s+(?:exist|defined)|Test-Path\s+-not|Test-Path\s+\()[^\r\n]*?["']([^"']+(?:python(?:\.exe)?|node\.exe|\.db|\.venv[^"']*|node_modules[^"']*))["']/gi)) prerequisites.push(match[1]);
  for (const match of value.matchAll(/(?:--port(?:=|\s+)|\b[A-Z0-9_]*PORT\s*=\s*["']?|\[\s*int\s*\]\s*\$?Port\s*=\s*)(\d{2,5})/gi)) ports.push(Number(match[1]));
  for (const match of value.matchAll(/between\s+(\d{2,5})\s+and\s+(\d{2,5})/gi)) portRanges.push({ start: Number(match[1]), end: Number(match[2]) });
  const detachedStarts = /(?:^|\n)\s*start\s+\/(?:b|min|max)|\bnohup\s+(?:node|npm|python|dotnet)\b|\bdaemonize\b/i.test(value);
  const startProcessCalls = /\bstart-process\s+(?:-filepath\s+)?["']?(?:node(?:\.exe)?|npm(?:\.cmd)?|pnpm(?:\.cmd)?|yarn(?:\.cmd)?|bun(?:\.exe)?|powershell(?:\.exe)?|pwsh(?:\.exe)?|python(?:\d+(?:\.\d+)?)?(?:\.exe)?|dotnet(?:\.exe)?|java(?:\.exe)?)(?:["'\s]|$)/i.test(value);
  const capturedStarts = [...value.matchAll(/\$(\w+)\s*=\s*start-process\b[^\r\n]*(?:^|\s)-passthru\b/gi)].map(match => match[1]);
  const allCapturedStartsAreStopped = capturedStarts.length > 0 && capturedStarts.every(name => new RegExp(`\\bstop-process\\b[^\\r\\n]*\\$${name}\\b`, 'i').test(value));
  const unownedStartProcess = startProcessCalls && !allCapturedStartsAreStopped;
  return {
    interactive: /(?:^|\n)\s*(?:choice\s|read-host\b|\[console\]::readkey)/im.test(value),
    detached: detachedStarts || unownedStartProcess,
    mayInstallDependencies: /\b(?:npm(?:\.cmd)?\s+(?:ci|install)|npm-cli\.js["']?\s+install|pnpm(?:\.cmd)?\s+install|yarn(?:\.cmd)?\s+install|bun(?:\.cmd)?\s+install|pip(?:3)?\s+install|uv\s+sync)|\binstall\s+--prefix\b|\bNPM_CLI\b[^\r\n]*\bci\b/i.test(value),
    runtimeRequirements: [...new Set(runtimeRequirements)], optionalRuntimeRequirements:[...new Set(optionalRuntimeRequirements)],
    ports: [...new Set(ports.filter(port => Number.isInteger(port) && port > 0 && port <= 65535))], portRanges,
    compatibilityWarnings, prerequisites: [...new Set(prerequisites)]
  };
}

function portsForStage(text, stage, fallback = []) {
  const tag = stage === 'development' ? /(?:DEV|DEVELOPMENT)/i : stage === 'live' ? /(?:LIVE|PROD|PRODUCTION)/i : stage === 'beta' ? /BETA/i : null;
  if (!tag) return fallback;
  const scoped = [];
  let blockStage = null;
  for (const line of String(text || '').split(/\r?\n/)) {
    const label = /^\s*:([a-z][a-z0-9_-]*)\s*$/i.exec(line)?.[1]?.toLowerCase();
    if (label) blockStage = /^(?:live|prod|production)$/.test(label) ? 'live' : /^(?:dev|development)$/.test(label) ? 'development' : /^(?:beta)$/.test(label) ? 'beta' : /^(?:test|testing)$/.test(label) ? 'test' : null;
    if (blockStage ? blockStage !== stage : !tag.test(line)) continue;
    for (const match of line.matchAll(/(?:--port(?:=|\s+)|\b[A-Z0-9_]*PORT\s*=\s*["']?|\[\s*int\s*\]\s*\$?Port\s*=\s*)(\d{2,5})/gi)) scoped.push(Number(match[1]));
  }
  return scoped.length ? [...new Set(scoped.filter(port => port > 0 && port <= 65535))] : fallback;
}

async function scriptChain(root, initial, maxDepth = 5) {
  const result = [], seen = new Set();
  async function visit(file, depth) {
    const full = path.resolve(file), rootPath = path.resolve(root);
    if (depth > maxDepth || seen.has(full) || !full.startsWith(rootPath + path.sep)) return;
    try { if (!(await fs.stat(full)).isFile()) return; } catch { return; }
    seen.add(full);
    const body = await readOptional(full, 192 * 1024).catch(() => '');
    result.push({ file: full, body });
    const references = new Set();
    const patterns = [
      /(?:call\s+)?["']?((?:%~dp0|\$PSScriptRoot)?[\w .\\/-]+\.(?:bat|cmd|ps1|sh|mjs|cjs|js))["']?/gi,
      /-File\s+["']([^"']+\.ps1)["']/gi
    ];
    for (const line of body.split(/\r?\n/)) {
      if (/^\s*(?:rem\b|::|#|\/\/)/i.test(line) || /\b(?:echo|write-host|write-output|write-error|throw)\b/i.test(line)) continue;
      if (!/(?:\bcall\b|\bpowershell(?:\.exe)?\b|\bpwsh\b|\bnode(?:\.exe)?\b|\b(?:npm|pnpm|yarn|bun)\b|\bstart-process\b|\bjoin-path\b|^\s*&)/i.test(line)) continue;
      for (const pattern of patterns) for (const match of line.matchAll(pattern)) {
        const raw = match[1].replace(/^(?:node(?:\.exe)?|powershell(?:\.exe)?|pwsh)\s+/i,'').replace(/%~dp0/ig, '').replace(/\$PSScriptRoot/ig, '').replace(/^[/\\]/, '').trim();
        if (!raw) continue;
        const candidate = path.resolve(path.dirname(full), raw);
        if (!candidate.startsWith(rootPath + path.sep) || candidate === full) continue;
        try { if ((await fs.stat(candidate)).isFile()) references.add(candidate); } catch {}
      }
    }
    for (const child of references) await visit(child, depth + 1);
  }
  await visit(initial, 0);
  return result;
}

// Infer only from the selected command's actual package script or inspected
// startup chain. An early wrapper URL is not evidence that its server is ready.
async function inferLauncherReadiness(root, launcher) {
  if (launcher.readiness || launcher.manifestVersion === 1 || launcher.discoverySource === 'dreamer.json') return launcher.readiness || null;
  let pkg;
  try { pkg = JSON.parse(await readOptional(path.join(launcher.cwd || root, 'package.json'))); } catch { return null; }
  const scripts = pkg.scripts || {}, invoked = new Set();
  if (launcher.packageScript) invoked.add(launcher.packageScript);
  const args = launcher.args || [];
  if (/^(?:npm|pnpm|yarn|bun)(?:\.cmd|\.exe)?$/i.test(path.basename(launcher.command || ''))) invoked.add(args[0] === 'run' ? args[1] : args[0]);
  if (launcher.scriptPath) {
    const chain = await scriptChain(root, launcher.scriptPath);
    for (const item of chain) for (const line of item.body.split(/\r?\n/)) {
      if (/^\s*(?:#|rem\b|::)|\b(?:echo|write-host|write-output)\b/i.test(line)) continue;
      for (const match of line.matchAll(/\b(?:npm|pnpm|yarn|bun)(?:\.cmd|\.exe)?\s+(?:run\s+)?([\w:.-]+)/gi)) invoked.add(match[1]);
    }
  }
  if ([...invoked].some(name => /^\s*vite(?:\s*$|\s+(?:--|dev\b|serve\b))/i.test(scripts[name] || ''))) {
    return { type: 'vite-output', timeoutMs: 180000, detectedFrom: 'selected launcher package script; Vite ready output and local HTTP response' };
  }
  return null;
}

function launcherScriptName(stem) {
  if (excluded.test(stem)) return false;
  return /^(?:start|run|launch|serve)(?:$|[-_.\s])/i.test(stem) || /^(?:dev|development|beta)$/i.test(stem);
}

function scriptStage(stem, text) {
  if (/(?:^|[-_.\s])beta(?:$|[-_.\s])/i.test(stem) || /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?beta(?:\s|$)/i.test(text)) return 'beta';
  if (/(?:^|[-_.\s])(?:dev|development)(?:$|[-_.\s])/i.test(stem) || /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:dev|development)(?:\s|$)/i.test(text)) return 'development';
  // A generic start/run script is not proof of a production Live build.
  return 'development';
}

async function scriptTarget(file, root, manager) {
  const stem = path.basename(file).replace(scriptExt, '');
  if (!launcherScriptName(stem)) return null;
  const chain = await scriptChain(root, file), body = chain.map(item => item.body).join('\n');
  const stage = scriptStage(stem, body);
  const facts = scriptFacts(body);
  facts.ports = portsForStage(body, stage, facts.ports);
  let command, args;
  if (/\.ps1$/i.test(file)) { command = 'powershell.exe'; args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file]; }
  else if (/\.(?:bat|cmd)$/i.test(file)) { command = process.platform === 'win32' ? (process.env.ComSpec || 'cmd.exe') : file; args = process.platform === 'win32' ? ['/d', '/s', '/c', `""${file}""`] : []; }
  else if (/\.sh$/i.test(file) && process.platform === 'win32') { command = 'bash.exe'; args = [file]; }
  else { command = file; args = []; }
  const scriptsText = chain.map(item => item.body).join('\n');
  const targetFacts = { ...facts, scriptPath: file, scriptChain: chain.map(item => item.file), scriptHash: createHash('sha256').update(body).digest('hex'), packageManager: manager,
    workingDirectoryEvidence: /(?:pushd|cd\s+\/d|set-location).*?(?:~dp0|PSScriptRoot|projectRoot)/i.test(scriptsText) ? 'chain selects its own project directory' : 'Dreamer uses the registered project root' };
  const managerScript = /\b(npm|pnpm|yarn|bun)\s+(?:run\s+)?([\w:.-]+)/i.exec(body);
  if (managerScript) {
    const named = managerScript[2];
    if (/(?:^|:)dev$|development/i.test(named)) targetFacts.stageEvidence = 'delegates to a Development package script';
    if (/\b(?:ci|install)\b/i.test(named) || facts.mayInstallDependencies) targetFacts.mayInstallDependencies = true;
  }
  const discovered = target(`script-${stem.toLowerCase().replace(/[^a-z0-9._-]/g, '-')}`, stem, stage, command, args, root, 'startup-script', targetFacts);
  if (process.platform === 'win32' && /\.(?:bat|cmd)$/i.test(file) && /%\*/.test(chain[0]?.body || '')) {
    const browserScript = chain.find(item => /\.ps1$/i.test(item.file) && /\[switch\]\s*\$NoBrowser\b/i.test(item.body) && /if\s*\(\s*-not\s*\$NoBrowser\s*\)\s*\{\s*Start-Process\s+["']http:\/\/(?:localhost|127\.0\.0\.1):\$(?:selectedPort|Port)\//i.test(item.body));
    const port = Number(/\[int\]\s*\$Port\s*=\s*(\d{2,5})/i.exec(browserScript?.body || '')?.[1]);
    if (port >= 1 && port <= 65535) {
      const readiness = await inferLauncherReadiness(root, discovered);
      if (readiness?.type === 'vite-output') {
        discovered.args.push('-NoBrowser');
        discovered.readiness = readiness;
        discovered.openUrl = `http://localhost:${port}/`;
      }
    }
  }
  return discovered;
}

function packageTargets(pkg, root, docsText, fileNames = []) {
  const scripts = pkg?.scripts && typeof pkg.scripts === 'object' ? pkg.scripts : {};
  const manager = detectPackageManager(pkg, fileNames), found = [], explicit = new Set();
  for (const match of docsText.matchAll(/\b(?:npm|pnpm|yarn|bun)\s+run\s+([A-Za-z0-9:_-]+)/gi)) explicit.add(match[1]);
  for (const match of docsText.matchAll(/\b(?:npm|pnpm|yarn|bun)\s+(start|serve)\b/gi)) explicit.add(match[1]);
  const add = (name, source) => {
    const command = scripts[name];
    if (typeof command !== 'string' || !command.trim()) return;
    const stage = classifyScript(name, command, source);
    if (!stage) return;
    const hookText = `${scripts[`pre${name}`] || ''}\n${command}\n${scripts[`post${name}`] || ''}`;
    const facts = scriptFacts(hookText);
    found.push(target(`package-${name.replace(/[^A-Za-z0-9._-]/g,'-')}`, `${name} (${manager} script)`, stage, manager, ['run', name], root, source, { packageManager: manager, packageScript: name, scriptCommand: command, ...facts }));
  };
  for (const name of explicit) add(name, 'documentation+package-script');
  for (const name of Object.keys(scripts)) add(name, 'project-configuration');
  return { targets: [...new Map(found.map(item => [item.id, item])).values()], manager };
}

function withDefault(targets) {
  if (targets.some(item => item.default)) return targets;
  const eligible = targets.filter(item => item.stage === 'live' && !item.interactive && !item.detached && !item.compatibilityWarnings?.length);
  const documented = eligible.filter(item => String(item.discoverySource || '').includes('documentation'));
  const production = eligible.filter(item => /(?:^|[:._-])(?:prod|production)(?:$|[:._-])/i.test(item.packageScript || item.name || ''));
  const chosen = eligible.length === 1 ? eligible[0] : documented.length === 1 ? documented[0] : production.length === 1 ? production[0] : null;
  if (chosen) chosen.default = true;
  return targets;
}
function uniqueTargets(...lists) { const byId = new Map(); for (const item of lists.flat()) { const previous = byId.get(item.id); if (!previous || item.discoverySource?.includes('documentation')) byId.set(item.id, item); } return [...byId.values()]; }

async function inspectPorts(root, manifest = {}, extraText = '') {
  const results = [], seen = new Set();
  const add = (service, port, source, sharedKey = null) => {
    const n = Number(port); if (!Number.isInteger(n) || n < 1 || n > 65535) return;
    const key = `${service}:${n}`; if (seen.has(key)) return; seen.add(key);
    results.push({ id: service.toLowerCase().replace(/[^a-z0-9._-]/g, '-'), service, port: n, source, sharedKey: sharedKey ? String(sharedKey) : null, assignment: null, status: 'detected' });
  };
  for (const item of manifest.targets || []) {
    if (item.readiness?.type === 'tcp') add(item.name || 'Application', item.readiness.port, `dreamer.json:${item.id}`, item.sharedKey);
    if (item.readiness?.type === 'http') { try { add(item.name || 'Application', new URL(item.readiness.url).port || (item.readiness.url.startsWith('https:') ? 443 : 80), `dreamer.json:${item.id}`, item.sharedKey); } catch {} }
  }
  const pkgText = await readOptional(path.join(root, 'package.json')).catch(() => ''); let pkg = {}; try { pkg = JSON.parse(pkgText); } catch {}
  for (const [name, command] of Object.entries(pkg.scripts || {})) for (const m of String(command).matchAll(/(?:--port(?:=|\s+)|\bPORT=)(\d{1,5})/gi)) add(name, m[1], `package.json:scripts.${name}`);
  for (const m of String(extraText).matchAll(/(?:--port(?:=|\s+)|\b[A-Z0-9_]*PORT\s*=\s*["']?)(\d{2,5})/gi)) add('Launcher service', m[1], 'startup-script-chain');
  for (const file of ['vite.config.js','vite.config.ts','vite.config.mjs','next.config.js','next.config.mjs','pyproject.toml','requirements.txt','docker-compose.yml','docker-compose.yaml','compose.yml','compose.yaml','.env.example','.env.development.example','README.md','README.txt','readme.md','Readme.md']) {
    const content = await readOptional(path.join(root, file)).catch(() => ''); if (!content) continue;
    if (/compose\.(?:ya?ml)|docker-compose\.(?:ya?ml)/i.test(file)) for (const m of content.matchAll(/(?:^|\s-)\s*["']?(\d{1,5}):(\d{1,5})["']?/gm)) add(`Container service ${m[2]}`, m[1], file);
    if (/\.env/i.test(file)) for (const m of content.matchAll(/^\s*(?:export\s+)?([A-Z0-9_]*PORT)\s*=\s*["']?(\d{1,5})/gm)) add(m[1].replace(/_PORT$/,'') || 'Application', m[2], file);
    if (/vite\.config/i.test(file)) for (const m of content.matchAll(/\bport\s*:\s*(\d{1,5})/g)) add('Vite', m[1], file);
    if (/README|readme/i.test(file)) for (const m of content.matchAll(/\b(?:localhost|127\.0\.0\.1):([0-9]{2,5})\b/g)) add('Documented service', m[1], file);
  }
  return results;
}

async function discoverProject(projectRoot, { onProgress } = {}) {
  const report = (completed, details = {}) => { try { onProgress?.({ completed: [...completed], details }); } catch {} };
  const root = path.resolve(projectRoot);
  const base = { status: 'unchecked', source: null, checkedAt: now(), targets: [], errors: [], ports: [], architecture: 'Unknown', documentation: [], scripts: [], problems: [], runtimeRequirements: [] };
  let files;
  try { const stat = await fs.stat(root); if (!stat.isDirectory()) throw new Error('Project location is not a folder.'); files = await fs.readdir(root, { withFileTypes: true }); }
  catch (error) { return { ...base, status: 'unable-to-launch', source: 'project-location', problems: [`Project folder is inaccessible: ${error.message}`] }; }
  let manifestResult;
  try { manifestResult = await discoverDirectory(root); }
  catch (error) { manifestResult = { status: 'unavailable', errors: [{ field: 'dreamer.json', message: error.message }], targets: [] }; }
  report(['manifest'], { manifestStatus: manifestResult.status, manifestVersion: manifestResult.manifestVersion ?? null, manifest: manifestResult.manifest || {} });
  const docs = [];
  for (const name of ['README.md','README.txt','readme.md','Readme.md','docs/README.md']) { const body = await readOptional(path.join(root, name)).catch(() => ''); if (body) docs.push({ path: name, content: body }); }
  const docsText = docs.map(item => item.content).join('\n');
  const pkgText = await readOptional(path.join(root, 'package.json')).catch(() => ''); let pkg = {}; try { pkg = JSON.parse(pkgText); } catch {}
  const names = files.map(item => item.name);
  const architecture = pkgText ? 'Node.js' : names.some(item => item === 'pyproject.toml' || item === 'requirements.txt') ? 'Python' : names.some(item => /\.(?:sln|csproj)$/i.test(item)) ? '.NET' : names.some(item => item === 'Cargo.toml') ? 'Rust' : 'Unknown';
  const detectedName = manifestResult.manifest?.name || pkg.name || path.basename(root);
  report(['manifest', 'identity'], { name: detectedName, architecture, manifestStatus: manifestResult.status, manifestVersion: manifestResult.manifestVersion ?? null, manifest: manifestResult.manifest || {} });
  const manager = detectPackageManager(pkg, names);
  const scripts = names.filter(name => scriptExt.test(name));
  const manifestUsable = manifestResult.status === 'valid' && manifestResult.targets.length > 0;
  const legacyUsable = manifestResult.status === 'legacy' && manifestResult.targets.length > 0;
  const manifestUnsupported = ['unsupported','malformed','invalid','unavailable'].includes(manifestResult.status);
  let targets = [], source = null, errors = manifestResult.errors || [], chainText = '';
  if (manifestUsable) { targets = withDefault(manifestResult.targets.map(item => ({ ...item, discoverySource: 'dreamer.json' }))); source = 'dreamer.json'; }
  else if (legacyUsable) { targets = manifestResult.targets.map(item => ({ ...item, cwd: item.cwd || root, discoverySource: 'legacy-dreamer-manifest' })); source = 'legacy-dreamer-manifest'; }
  else {
    const scriptCandidates = [];
    for (const name of scripts) { const item = await scriptTarget(path.join(root, name), root, manager); if (item) scriptCandidates.push(item); }
    const packageResult = packageTargets(pkg, root, docsText, names);
    const docsCommands = packageResult.targets.filter(item => item.discoverySource.includes('documentation'));
    const packageCandidates = packageResult.targets;
    for (const candidate of [...scriptCandidates, ...packageCandidates]) {
      let candidateChainText = '';
      if (candidate.scriptPath) {
        const chain = await scriptChain(root, candidate.scriptPath); candidate.scriptChain = chain.map(item => item.file); candidate.chainFiles = chain.map(item => path.relative(root, item.file));
        candidateChainText += '\n' + chain.map(item => item.body).join('\n');
      } else if (candidate.packageScript) {
        const command = `${pkg.scripts?.[`pre${candidate.packageScript}`] || ''}\n${candidate.scriptCommand || ''}\n${pkg.scripts?.[`post${candidate.packageScript}`] || ''}`;
        const refs=new Set();
        for(const match of command.matchAll(/-File\s+["']([^"']+\.(?:bat|cmd|ps1|mjs|cjs|js))["']/gi))refs.add(match[1]);
        for(const line of command.split(/\r?\n/)){const match=/^\s*(?:node(?:\.exe)?\s+)?["']?(.+?\.(?:bat|cmd|ps1|mjs|cjs|js))["']?(?=\s|$)/i.exec(line);if(match)refs.add(match[1])}
        for (const reference of refs) {
          const ref = path.resolve(root, reference.trim().replace(/^\.\//,''));
          if (ref.startsWith(root + path.sep)) {
            const chain = await scriptChain(root, ref); candidate.scriptChain = [...new Set([...(candidate.scriptChain || []), ...chain.map(item => item.file)])];
            candidate.chainFiles = [...new Set([...(candidate.chainFiles || []), ...chain.map(item => path.relative(root, item.file))])];
            candidateChainText += '\n' + chain.map(item => item.body).join('\n');
          }
        }
      }
      chainText += candidateChainText;
      const facts = scriptFacts(`${pkg.scripts?.[`pre${candidate.packageScript}`] || ''}\n${candidate.scriptCommand || ''}\n${candidateChainText}`);
      facts.ports = portsForStage(candidateChainText, candidate.stage, facts.ports);
      candidate.interactive ||= facts.interactive; candidate.detached ||= facts.detached; candidate.mayInstallDependencies ||= facts.mayInstallDependencies;
      candidate.runtimeRequirements = [...new Set([...(candidate.runtimeRequirements || []), ...facts.runtimeRequirements])];
      candidate.optionalRuntimeRequirements = [...new Set([...(candidate.optionalRuntimeRequirements || []), ...facts.optionalRuntimeRequirements])];
      candidate.prerequisites = [...new Set([...(candidate.prerequisites || []), ...facts.prerequisites])];
      candidate.ports = [...new Set([...(candidate.ports || []), ...facts.ports])];
      candidate.portRanges = [...(candidate.portRanges || []), ...(facts.portRanges || [])].filter((range, index, all) => all.findIndex(item => item.start === range.start && item.end === range.end) === index);
      candidate.compatibilityWarnings = [...new Set([...(candidate.compatibilityWarnings || []), ...facts.compatibilityWarnings])];
    }
    if (scriptCandidates.length) { targets = withDefault(uniqueTargets(scriptCandidates, docsCommands, packageCandidates)); source = 'startup-script'; }
    else if (docsCommands.length) { targets = withDefault(uniqueTargets(docsCommands, packageCandidates)); source = 'documentation'; }
    else if (packageCandidates.length) { targets = withDefault(packageCandidates); source = 'project-configuration'; }
  }
  const runtimeRequirements = [];
  for (const filename of ['.nvmrc','.node-version','.python-version','runtime.txt']) { const text = (await readOptional(path.join(root, filename), 4096)).trim(); if (text) runtimeRequirements.push(`${filename}: ${text}`); }
  if (pkg.engines?.node) runtimeRequirements.push(`Node.js ${pkg.engines.node} (package engines)`);
  if (pkg.packageManager) runtimeRequirements.push(`${pkg.packageManager} (packageManager)`);
  const pythonMetadata = await readOptional(path.join(root,'pyproject.toml')).catch(()=>''), pythonRequirement = /requires-python\s*=\s*["']([^"']+)["']/i.exec(pythonMetadata);
  if (pythonRequirement) runtimeRequirements.push(`Python ${pythonRequirement[1]} (pyproject)`);
  report(['manifest', 'identity', 'runtime'], { runtimeRequirements: [...runtimeRequirements], architecture, manifestStatus: manifestResult.status, manifestVersion: manifestResult.manifestVersion ?? null, manifest: manifestResult.manifest || {} });
  const ports = await inspectPorts(root, manifestUsable || legacyUsable ? manifestResult.manifest : {}, chainText);
  if (!manifestUsable && !legacyUsable) for (const item of targets) if (!item.readiness) item.readiness = await inferLauncherReadiness(root, item);
  for (const targetItem of targets) for (const port of targetItem.ports || []) if (!ports.some(item => item.port === port)) ports.push({ id: `launcher-${port}`, service: targetItem.name, port, source: targetItem.scriptPath || targetItem.packageScript || 'startup-script', sharedKey: null, assignment: null, status: 'detected' });
  if (targets.length === 1 && !targets[0].readiness) { const candidate = ports.find(item => item.source === `package.json:scripts.${targets[0].packageScript}` || /^(?:README|readme)\.md$/i.test(item.source) || item.source === 'startup-script-chain'); if (candidate) targets[0].readiness = { type: 'tcp', host: '127.0.0.1', port: candidate.port, timeoutMs: 30000, detectedFrom: candidate.source }; }
  report(['manifest', 'identity', 'runtime', 'launch'], { architecture, runtimeRequirements: [...runtimeRequirements], targetCount: targets.length, targets: targets.map(({ id, name, stage, kind, readiness, shutdown }) => ({ id, name, stage, kind, readiness, shutdown })), manifestStatus: manifestResult.status, manifestVersion: manifestResult.manifestVersion ?? null, manifest: manifestResult.manifest || {}, ports: ports.map(item => ({ service: item.service, port: item.port, source: item.source })) });
  const status = targets.length && targets.every(item => item.detached) ? 'blocked' : targets.length ? 'launchable' : 'unable-to-launch';
  const problems = [];
  if (!targets.length) problems.push(manifestUnsupported ? 'No supported valid manifest or unambiguous existing startup method was found.' : 'No reliable startup method was found. Dreamer did not infer arguments or execute project commands.');
  if (status === 'blocked') problems.push('All detected startup scripts appear to detach their process. Dreamer blocks them because shutdown ownership cannot be guaranteed.');
  if (targets.length && !targets.some(item => item.stage === 'live' && item.default)) problems.push(targets.some(item => item.stage === 'live') ? 'Live launchers exist, but none is a safe unambiguous default.' : 'No Live launcher was identified. Development and Beta are not substituted as the default.');
  if (manifestResult.status === 'valid' && !manifestResult.targets.length) problems.push('Manifest validation did not produce a usable launcher.');
  if (targets.some(item => item.mayInstallDependencies)) problems.push('A discovered startup chain may install dependencies. Dreamer requires explicit approval before running it.');
  const normalized = { ...base, status, source, manifestStatus: manifestResult.status, manifestVersion: manifestResult.manifestVersion ?? null, manifest: manifestResult.manifest || {}, errors, targets, defaultLauncherId: targets.find(item => item.default)?.id || null, checkedAt: now(), architecture, packageManager: manager, documentation: docs.map(item => item.path), scripts, problems, ports, runtimeRequirements };
  report(['manifest', 'identity', 'runtime', 'launch', 'readiness'], { architecture, runtimeRequirements: [...runtimeRequirements], targetCount: targets.length, targets: targets.map(({ id, name, stage, kind, readiness, shutdown }) => ({ id, name, stage, kind, readiness, shutdown })), manifestStatus: manifestResult.status, manifestVersion: manifestResult.manifestVersion ?? null, manifest: manifestResult.manifest || {}, ports: ports.map(item => ({ service: item.service, port: item.port, source: item.source })) });
  return normalized;
}

module.exports = { classifyScript, detectPackageManager, discoverProject, inspectPorts, packageTargets, scriptFacts, scriptTarget, inferLauncherReadiness };
