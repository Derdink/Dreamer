const fs = require('node:fs/promises');
const path = require('node:path');
const { safeProjectLogo } = require('./security-boundaries.cjs');

const stages = new Set(['live', 'development', 'beta']);
const minTimeout = 1000;
const maxTimeout = 120000;

function withinProject(projectRoot, value) {
  if (typeof value !== 'string' || !value.trim() || path.isAbsolute(value)) return null;
  const root = path.resolve(projectRoot);
  const resolved = path.resolve(root, value);
  const relative = path.relative(root, resolved);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null;
  return resolved;
}

function validUrl(value, localOnly = false) {
  if (typeof value !== 'string' || !value.trim()) return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  const local = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  if (localOnly && !local) return null;
  return url;
}

function legacyDiscovery(manifest, projectRoot) {
  const targets = Array.isArray(manifest.targets)
    ? manifest.targets.filter(item => item && typeof item === 'object' && !Array.isArray(item)).map(item => ({ ...item, cwd: item.cwd || projectRoot }))
    : [];
  return { status: 'legacy', manifestVersion: null, targets, errors: [], defaultLauncherId: targets.find(item => item.default)?.id || null };
}

function invalidTarget(errors, id, field, message) {
  errors.push({ targetId: id || '(unknown)', field, message });
}

function normalizeV1(manifest, projectRoot) {
  const errors = [];
  if (typeof manifest.name !== 'string' || !manifest.name.trim()) errors.push({ targetId: '', field: 'name', message: 'Application name must be a non-empty string.' });
  for (const field of ['tagline', 'version', 'logo']) if (manifest[field] !== undefined && typeof manifest[field] !== 'string') errors.push({ targetId: '', field, message: `${field} must be a string.` });
  if (typeof manifest.logo === 'string' && manifest.logo && !safeProjectLogo(manifest.logo)) errors.push({ targetId: '', field: 'logo', message: 'logo must be a relative image path contained within the project folder.' });
  if (typeof manifest.logo === 'string' && manifest.logo && !validProjectLogo(manifest.logo)) errors.push({ targetId: '', field: 'logo', message: 'logo must be a relative image path contained within the project folder.' });
  if (manifest.brandColor !== undefined && (typeof manifest.brandColor !== 'string' || !/^#[0-9a-f]{6}$/i.test(manifest.brandColor))) errors.push({ targetId: '', field: 'brandColor', message: 'brandColor must use #RRGGBB format.' });
  if (!Array.isArray(manifest.targets) || manifest.targets.length === 0) errors.push({ targetId: '', field: 'targets', message: 'V1 requires at least one launcher in targets.' });

  const ids = new Set();
  const normalized = [];
  for (const item of Array.isArray(manifest.targets) ? manifest.targets : []) {
    const target = item && typeof item === 'object' && !Array.isArray(item) ? item : {};
    const id = typeof target.id === 'string' ? target.id : '';
    const name = typeof target.name === 'string' ? target.name : '';
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id)) invalidTarget(errors, id, 'id', 'id must be a stable 1–64 character identifier.');
    if (id && ids.has(id)) invalidTarget(errors, id, 'id', 'Launcher ids must be unique.');
    if (id) ids.add(id);
    if (!name.trim()) invalidTarget(errors, id, 'name', 'name must be a non-empty string.');
    if (!stages.has(target.stage)) invalidTarget(errors, id, 'stage', 'stage must be live, development or beta.');
    if (!['process', 'hosted'].includes(target.kind)) invalidTarget(errors, id, 'kind', 'kind must be process or hosted.');
    if (target.version !== undefined && (typeof target.version !== 'string' || !target.version.trim())) invalidTarget(errors, id, 'version', 'version, when provided, must be a non-empty string.');

    let cwd;
    if (target.kind === 'process') {
      cwd = withinProject(projectRoot, target.cwd);
      if (!cwd) invalidTarget(errors, id, 'cwd', 'cwd must be a relative path contained within the project folder.');
      if (typeof target.command !== 'string' || !target.command.trim()) invalidTarget(errors, id, 'command', 'process launchers require a non-empty executable command.');
      if (!Array.isArray(target.args) || target.args.some(arg => typeof arg !== 'string')) invalidTarget(errors, id, 'args', 'args must be an array of literal strings.');
      validateReadiness(errors, id, target.readiness);
      if (target.portBinding !== undefined) {
        const binding = target.portBinding;
        let readinessPort = null;
        if (target.readiness?.type === 'tcp') readinessPort = target.readiness.port;
        if (target.readiness?.type === 'http') readinessPort = Number(validUrl(target.readiness.url, true)?.port || 0);
        const env = typeof binding?.env === 'string' && /^[A-Za-z_][A-Za-z_0-9]*$/.test(binding.env);
        const arg = Number.isInteger(binding?.argumentIndex) && binding.argumentIndex >= 0 && binding.argumentIndex < (target.args || []).length && target.args[binding.argumentIndex] === String(binding.port);
        if (!binding || typeof binding !== 'object' || !integerBetween(binding.port, 1, 65535) || readinessPort !== binding.port || env === arg || target.openUrl && Number(validUrl(target.openUrl, true)?.port) !== binding.port)
          invalidTarget(errors, id, 'portBinding', 'portBinding requires the readiness/openUrl port and exactly one supported env name or literal argumentIndex for the same port.');
      }
      if (!target.shutdown || target.shutdown.mode !== 'process-tree') invalidTarget(errors, id, 'shutdown', 'process launchers require shutdown.mode process-tree.');
      if (target.shutdown?.gracePeriodMs !== undefined && !integerBetween(target.shutdown.gracePeriodMs, 0, 30000)) invalidTarget(errors, id, 'shutdown.gracePeriodMs', 'gracePeriodMs must be an integer from 0 to 30000.');
      if (target.openUrl !== undefined) {
        const openUrl = validUrl(target.openUrl, true);
        if (!openUrl) invalidTarget(errors, id, 'openUrl', 'openUrl must be an HTTP(S) URL on localhost, 127.0.0.1 or ::1 without embedded credentials.');
        if (target.readiness?.type !== 'http' || !validUrl(target.readiness.url, true) || openUrl?.origin !== validUrl(target.readiness.url, true)?.origin) invalidTarget(errors, id, 'openUrl', 'openUrl requires HTTP readiness on the same local origin.');
      }
    } else if (target.kind === 'hosted') {
      if (!validUrl(target.url)) invalidTarget(errors, id, 'url', 'hosted launchers require an HTTP(S) URL without embedded credentials.');
      for (const field of ['command', 'args', 'cwd', 'readiness', 'shutdown', 'openUrl', 'portBinding']) if (target[field] !== undefined) invalidTarget(errors, id, field, `${field} is not supported for hosted launchers.`);
    }
    if (target.shutdown?.gracePeriodMs !== undefined && !integerBetween(target.shutdown.gracePeriodMs, 0, 30000) && target.kind === 'hosted') invalidTarget(errors, id, 'shutdown.gracePeriodMs', 'hosted launchers do not support shutdown settings.');
    if (id && name.trim() && stages.has(target.stage) && ['process', 'hosted'].includes(target.kind)) {
      normalized.push({
        ...target,
        id,
        name: name.trim(),
        stage: target.stage,
        kind: target.kind,
        default: false,
        ...(target.kind === 'process' ? { cwd, args: Array.isArray(target.args) ? target.args.slice() : [] } : { url: target.url, args: [] })
      });
    }
  }

  const live = normalized.filter(target => target.stage === 'live');
  const defaultId = manifest.defaultLauncherId;
  if (defaultId !== undefined && typeof defaultId !== 'string') errors.push({ targetId: '', field: 'defaultLauncherId', message: 'defaultLauncherId must be a launcher id string.' });
  if (live.length > 1 && !defaultId) errors.push({ targetId: '', field: 'defaultLauncherId', message: 'Multiple Live launchers require defaultLauncherId.' });
  if (defaultId !== undefined && !normalized.some(target => target.id === defaultId && (target.stage === 'live' || !live.length && target.stage === 'development'))) errors.push({ targetId: '', field: 'defaultLauncherId', message: 'defaultLauncherId must identify a Live launcher, or a Development launcher when no Live launcher exists.' });
  if (live.length === 1 && defaultId !== undefined && defaultId !== live[0].id) errors.push({ targetId: '', field: 'defaultLauncherId', message: 'When a Live launcher exists, it must be the default.' });

  const selectedDefault = live.length === 1 ? live[0].id : defaultId;
  if (!errors.length && selectedDefault) normalized.find(target => target.id === selectedDefault).default = true;
  const normalizedManifest = { ...manifest, name: typeof manifest.name === 'string' ? manifest.name.trim() : manifest.name };
  if (typeof manifest.tagline === 'string') normalizedManifest.tagline = manifest.tagline.trim();
  if (typeof manifest.version === 'string') normalizedManifest.version = manifest.version.trim();
  if (typeof manifest.brandColor === 'string') normalizedManifest.brandColor = manifest.brandColor.toLowerCase();
  if (!errors.length) {
    normalizedManifest.targets = normalized;
    if (selectedDefault) normalizedManifest.defaultLauncherId = selectedDefault;
    else delete normalizedManifest.defaultLauncherId;
  }
  return { status: errors.length ? 'invalid' : 'valid', manifestVersion: 1, targets: errors.length ? [] : normalized, errors, defaultLauncherId: errors.length ? null : (selectedDefault || null), manifest: errors.length ? manifest : normalizedManifest };
}

function validProjectLogo(value) {
  if (typeof value !== 'string' || value.length > 1024 || /[\u0000-\u001f\u007f?#%]/.test(value) || value.includes('\\') || value.startsWith('/') || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(value)) return false;
  const parts = value.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) return false;
  return /\.(?:png|jpe?g|webp|gif|svg|ico)$/i.test(value);
}

function integerBetween(value, min, max) { return Number.isInteger(value) && value >= min && value <= max; }

function validateReadiness(errors, id, readiness) {
  if (!readiness || typeof readiness !== 'object' || Array.isArray(readiness)) {
    invalidTarget(errors, id, 'readiness', 'process launchers require a readiness object.');
    return;
  }
  if (!['http', 'tcp', 'stdout', 'process'].includes(readiness.type)) {
    invalidTarget(errors, id, 'readiness.type', 'readiness.type must be http, tcp, stdout or process.');
    return;
  }
  if (readiness.timeoutMs !== undefined && !integerBetween(readiness.timeoutMs, minTimeout, maxTimeout)) invalidTarget(errors, id, 'readiness.timeoutMs', 'timeoutMs must be an integer from 1000 to 120000.');
  if (readiness.type === 'http' && !validUrl(readiness.url, true)) invalidTarget(errors, id, 'readiness.url', 'HTTP readiness requires an HTTP(S) loopback URL without embedded credentials.');
  if (readiness.type === 'tcp' && (!(readiness.host === 'localhost' || readiness.host === '127.0.0.1' || readiness.host === '::1') || !integerBetween(readiness.port, 1, 65535))) invalidTarget(errors, id, 'readiness', 'TCP readiness requires a loopback host and port from 1 to 65535.');
  if (readiness.type === 'stdout' && (typeof readiness.contains !== 'string' || !readiness.contains.length || readiness.contains.length > 256)) invalidTarget(errors, id, 'readiness.contains', 'stdout readiness requires a literal marker from 1 to 256 characters.');
  if (readiness.type === 'process' && !integerBetween(readiness.stableForMs, 250, 10000)) invalidTarget(errors, id, 'readiness.stableForMs', 'process readiness requires stableForMs from 250 to 10000.');
}

function discoverManifest(raw, projectRoot) {
  const checkedAt = new Date().toISOString();
  if (raw === null) return { status: 'missing', manifestVersion: null, targets: [], errors: [], defaultLauncherId: null, checkedAt };
  let manifest;
  try { manifest = JSON.parse(raw); }
  catch (error) { return { status: 'malformed', manifestVersion: null, targets: [], errors: [{ targetId: '', field: 'dreamer.json', message: `Invalid JSON: ${error.message}` }], defaultLauncherId: null, checkedAt }; }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return { status: 'invalid', manifestVersion: null, targets: [], errors: [{ targetId: '', field: 'dreamer.json', message: 'Manifest root must be a JSON object.' }], defaultLauncherId: null, checkedAt, manifest: {} };
  if (manifest.manifestVersion === undefined) return { ...legacyDiscovery(manifest, projectRoot), checkedAt, manifest };
  if (manifest.manifestVersion !== 1) return { status: 'unsupported', manifestVersion: manifest.manifestVersion, targets: [], errors: [{ targetId: '', field: 'manifestVersion', message: `Manifest version ${String(manifest.manifestVersion)} is not supported.` }], defaultLauncherId: null, checkedAt, manifest };
  return { ...normalizeV1(manifest, projectRoot), checkedAt };
}

async function discoverDirectory(projectRoot) {
  let raw;
  try {
    const root = await fs.realpath(projectRoot);
    const file = path.join(root, 'dreamer.json');
    const stat = await fs.lstat(file);
    if (stat.isSymbolicLink() || !stat.isFile()) throw Error('Manifest must be a regular file inside the project folder.');
    if (stat.size > 256 * 1024) throw Error('Manifest exceeds the 256 KB discovery limit.');
    const real = await fs.realpath(file);
    const relative = path.relative(root, real);
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw Error('Manifest resolves outside the project folder.');
    raw = await fs.readFile(real, 'utf8');
  }
  catch (error) {
    if (error.code === 'ENOENT') return discoverManifest(null, projectRoot);
    return { status: 'unavailable', manifestVersion: null, targets: [], errors: [{ targetId: '', field: 'dreamer.json', message: `Could not read manifest: ${error.message}` }], defaultLauncherId: null, checkedAt: new Date().toISOString(), manifest: {} };
  }
  return discoverManifest(raw, projectRoot);
}

module.exports = { discoverDirectory, discoverManifest, normalizeV1, withinProject, validProjectLogo };
