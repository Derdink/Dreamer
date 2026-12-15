const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

const managers = new Set(['npm', 'pnpm', 'yarn', 'bun', 'npx', 'pnpx', 'yarnpkg']);

function commandName(command) {
  return path.basename(String(command || '').trim().replace(/^['"]|['"]$/g, '')).replace(/\.cmd$|\.exe$|\.bat$/i, '').toLowerCase();
}

function invalidLauncherReason(target, projectPath) {
  if (!target || typeof target !== 'object') return 'Launcher configuration is missing.';
  const kind = target.kind || (target.url ? 'hosted' : 'process');
  if (kind === 'hosted') {
    try {
      const url = new URL(target.url);
      return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? '' : 'Hosted launcher URL is invalid.';
    } catch { return 'Hosted launcher URL is missing or invalid.'; }
  }
  if (kind !== 'process') return 'Launcher type is unsupported.';
  if (typeof target.command !== 'string' || !target.command.trim()) return 'Executable command is empty.';
  const args = target.args === undefined ? [] : target.args;
  if (!Array.isArray(args) || args.some(value => typeof value !== 'string')) return 'Arguments must be an array of strings.';
  if (managers.has(commandName(target.command)) && args.length === 0) return `Bare ${commandName(target.command)} has no launch script or arguments.`;
  const cwd = path.resolve(projectPath, target.cwd || '.');
  if (!fs.existsSync(cwd)) return `Working directory does not exist: ${cwd}`;
  try { if (!fs.statSync(cwd).isDirectory()) return `Working directory is not a folder: ${cwd}`; }
  catch { return `Working directory is unavailable: ${cwd}`; }
  if (target.scriptPath && !fs.existsSync(target.scriptPath)) return `Startup script is missing: ${target.scriptPath}`;
  return '';
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableValue(value[key])]));
  return value;
}

function launcherIdentity(target) {
  return JSON.stringify(stableValue([
    target?.id || '', target?.kind || 'process', target?.stage || '', target?.command || '',
    Array.isArray(target?.args) ? target.args : [], path.resolve(target?.cwd || '.'), target?.url || '',
    target?.readiness || null, target?.shutdown || null, target?.openUrl || '', target?.portBinding || null,
    target?.sharedKey || '', Boolean(target?.detached),
    target?.scriptPath || '', target?.scriptHash || '', target?.packageScript || '', target?.scriptCommand || ''
  ]));
}

function reconcileSavedTargets(application, discovery) {
  const saved = Array.isArray(application?.targets) ? application.targets : [];
  // A failed read cannot establish that a launcher was removed.
  if (discovery?.source === 'project-location' || ['invalid', 'malformed', 'unsupported', 'unavailable'].includes(discovery?.manifestStatus))
    return { targets: saved, removed: [], reliable: false };
  const detected = new Map((discovery?.targets || []).map(target => [launcherIdentity(target), target]));
  const removed = saved.filter(target => !detected.has(launcherIdentity(target)));
  const retained = saved.filter(target => detected.has(launcherIdentity(target)));
  const defaultId = discovery?.defaultLauncherId || retained.find(target => target.default)?.id;
  return { targets: retained.map(target => ({ ...target, default: Boolean(defaultId && target.id === defaultId) })), removed, reliable: true };
}

function requiresExplicitAcceptance(target, isApproved = false) {
  const generated = /^(?:package-|script-|docs-)/i.test(String(target?.id || '')) && Boolean(target?.discoverySource);
  return generated && !target?.dreamerAccepted && !isApproved;
}

function reconcileLaunchers(application, discovery, isApproved = () => false) {
  const saved = Array.isArray(application?.targets) ? application.targets : [];
  const usable = [], invalid = [], pending = [];
  for (const target of saved) {
    const reason = invalidLauncherReason(target, application.path);
    if (reason) invalid.push({ ...target, default: false, invalidReason: reason });
    else {
      if (requiresExplicitAcceptance(target, isApproved(target))) pending.push({ ...target, default: false, pendingAcceptance: true });
      else usable.push(target);
    }
  }
  const acceptedKeys = new Set(usable.map(launcherIdentity));
  const proposals = (discovery?.targets || []).filter(target => !invalidLauncherReason(target, application.path) && !acceptedKeys.has(launcherIdentity(target)));
  // A stale generated entry is not a candidate. Only a launcher present in
  // this read-only discovery pass can be accepted; this also keeps old
  // maintenance scripts from resurfacing after the discovery rules improve.
  return { accepted: usable, invalid, pending, proposals, defaultTarget: usable.find(target => target.default) || null };
}

function defaultLauncherReason(target, targets, projectPath) {
  const invalid = invalidLauncherReason(target, projectPath);
  if (invalid) return invalid;
  if (target.compatibilityWarnings?.length || target.detached || target.interactive) return 'This launcher has unresolved compatibility, process-ownership or interactive-input warnings.';
  const stage = String(target.stage || '').toLowerCase();
  if (stage === 'live') return '';
  if (stage === 'development' && !(targets || []).some(item => String(item.stage).toLowerCase() === 'live' && !invalidLauncherReason(item, projectPath) && !item.compatibilityWarnings?.length && !item.detached && !item.interactive)) return '';
  return 'Only Live, or Development when no valid Live launcher exists, can be the default.';
}

function acceptDiscoveredLauncher(application, proposal, makeDefault = false, defaultCandidates = null) {
  if (invalidLauncherReason(proposal, application.path)) throw new Error('The proposed launcher is incomplete or invalid.');
  const targets = Array.isArray(application.targets) ? application.targets : [];
  const identity = launcherIdentity(proposal);
  const existing = targets.find(target => !invalidLauncherReason(target, application.path) && launcherIdentity(target) === identity);
  if (existing && !makeDefault) return targets.map(target => launcherIdentity(target) === identity ? { ...target, dreamerAccepted: true } : target);
  if (makeDefault) { const reason = defaultLauncherReason(proposal, defaultCandidates || targets, application.path); if (reason) throw new Error(reason); }
  const next = targets.map(target => ({ ...target, default: invalidLauncherReason(target, application.path) ? false : Boolean(target.default && !makeDefault) }));
  if (!existing) next.push({ ...proposal, dreamerAccepted: true, default: Boolean(makeDefault) });
  else for (const target of next) if (launcherIdentity(target) === identity) { target.default = Boolean(makeDefault); target.dreamerAccepted = true; }
  return next;
}

async function persistLauncherAcceptance(registryFile, applicationId, proposal, discovery, makeDefault = false, defaultCandidates = null) {
  const applications = JSON.parse(await fsp.readFile(registryFile, 'utf8'));
  const application = applications.find(item => item.id === String(applicationId));
  if (!application) throw new Error('This application is not in Dreamer’s registry.');
  application.targets = acceptDiscoveredLauncher(application, proposal, makeDefault, defaultCandidates);
  application.launcherDiscovery = discovery;
  const temporary = `${registryFile}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(temporary, JSON.stringify(applications, null, 2), 'utf8');
  await fsp.rename(temporary, registryFile);
  return application;
}

module.exports = { acceptDiscoveredLauncher, commandName, defaultLauncherReason, invalidLauncherReason, launcherIdentity, persistLauncherAcceptance, reconcileLaunchers, reconcileSavedTargets, requiresExplicitAcceptance };
