const fs = require('node:fs/promises');
const path = require('node:path');
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const reservations = new Map();
let writes = Promise.resolve();
function serializedUpdate(file, update) {
  const task = writes.then(async () => { const data = await read(file); const result = update(data); await write(file, data); return result || data; });
  writes = task.catch(() => {});
  return task;
}

async function read(file) {
  try {
    const data = JSON.parse(await fs.readFile(file, 'utf8'));
    if (!data || data.version !== 1 || !Array.isArray(data.applications)) throw new Error('Dreamer port registry has an unsupported or malformed format.');
    return data;
  } catch (error) { if (error.code === 'ENOENT') return { version: 1, applications: [] }; throw error; }
}

async function write(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  await fs.writeFile(temp, JSON.stringify(data, null, 2));
  try {
    for (let attempt = 0; ; attempt++) {
      try { await fs.rename(temp, file); return; }
      catch (error) {
        if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt >= 5) throw error;
        await new Promise(resolve => setTimeout(resolve, 20 * (2 ** attempt)));
      }
    }
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

function normalizeServices(services) {
  return (Array.isArray(services) ? services : []).filter(item => Number.isInteger(item.port) && item.port > 0 && item.port <= 65535).map(item => ({
    id: String(item.id || item.service || `port-${item.port}`),
    service: String(item.service || item.name || 'Application service'),
    port: item.port,
    source: String(item.source || 'unknown'),
    sharedKey: item.sharedKey ? String(item.sharedKey) : null,
    status: 'detected'
  }));
}

async function syncApplication(file, application) {
  return serializedUpdate(file, data => {
  const projectPath = path.resolve(application.path || '');
  const previous = data.applications.find(item => item.id === application.id || path.resolve(item.path || '') === projectPath);
  const detected = normalizeServices(application.portServices || application.launcherDiscovery?.ports);
  const oldServices = new Map((previous?.services || []).map(item => [item.id, item]));
  const detectedIds = new Set(detected.map(item => item.id));
  const services = detected.map(item => { const previous = oldServices.get(item.id); return { ...previous, ...item, sharedKey: item.sharedKey || previous?.sharedKey || null, assignment: previous?.assignment ?? null }; });
  for (const previous of oldServices.values()) if (!detectedIds.has(previous.id)) services.push({ ...previous, status: 'previously-detected-unverified' });
  const next = { id: application.id, name: application.name || path.basename(projectPath), path: projectPath, updatedAt: new Date().toISOString(), services };
  data.applications = data.applications.filter(item => item.id !== application.id && path.resolve(item.path || '') !== projectPath);
  data.applications.push(next);
  return data;
  });
}

async function removeApplication(file, id) {
  return serializedUpdate(file, data => { data.applications = data.applications.filter(item => item.id !== id); return data; });
}

function conflictFor(data, appId, service) {
  return data.applications.flatMap(application => (application.services || []).map(other => ({ application, other })))
    .find(({ application, other }) => application.id !== appId && other.status !== 'previously-detected-unverified' && (other.assignment || other.port) === (service.assignment || service.port) && !(service.sharedKey && other.sharedKey === service.sharedKey));
}

function portAvailable(port, host = '127.0.0.1') {
  return new Promise(resolve => {
    const server = net.createServer();
    server.once('error', error => resolve({ available: false, code: error.code || 'PORT_CHECK_FAILED', message: error.message }));
    server.listen({ port, host, exclusive: true }, () => server.close(() => resolve({ available: true })));
  });
}

async function recommendPort(data, preferred = 3000) {
  const assigned = new Set(data.applications.flatMap(app => (app.services || []).filter(service => service.status !== 'previously-detected-unverified').map(service => service.assignment || service.port)));
  const start = Math.min(65536, Math.max(1024, preferred));
  for (const [first, last] of [[start, 65535], [1024, start - 1]]) {
    for (let port = first; port <= last; port++) {
      if (assigned.has(port) || reservations.has(port)) continue;
      const result = await portAvailable(port);
      if (result.available) return port;
    }
  }
  return null;
}

function targetPort(target) {
  const check = target?.readiness;
  if (check?.type === 'tcp') return check.port;
  if (check?.type === 'http') { try { return Number(new URL(check.url).port || (check.url.startsWith('https:') ? 443 : 80)); } catch {} }
  return null;
}

// A binding is an explicit promise from the launcher author that this single
// service accepts a port through an environment variable or a literal argv slot.
function validPortBinding(target) {
  const binding = target?.portBinding, original = targetPort(target);
  if (!binding || !Number.isInteger(original) || binding.port !== original) return null;
  const env = typeof binding.env === 'string' && /^[A-Za-z_][A-Za-z_0-9]*$/.test(binding.env);
  const arg = Number.isInteger(binding.argumentIndex) && binding.argumentIndex >= 0 && binding.argumentIndex < (target.args || []).length && target.args[binding.argumentIndex] === String(original);
  if (env === arg) return null;
  if (target.openUrl) { try { if (Number(new URL(target.openUrl).port) !== original) return null; } catch { return null; } }
  return binding;
}

function withPort(target, port) {
  const binding = validPortBinding(target);
  if (!binding) throw new Error('Launcher port binding is missing or inconsistent.');
  const next = { ...target, args: [...(target.args || [])], readiness: { ...target.readiness } };
  if (binding.argumentIndex !== undefined) next.args[binding.argumentIndex] = String(port);
  if (next.readiness.type === 'tcp') next.readiness.port = port;
  else { const url = new URL(next.readiness.url); url.port = String(port); next.readiness.url = url.href; }
  if (next.openUrl) { const url = new URL(next.openUrl); url.port = String(port); next.openUrl = url.href; }
  next.portBinding = { ...binding, selectedPort: port };
  return next;
}

async function prepareTargetPorts(file, application, target) {
  const original = targetPort(target), binding = application.keepFixedPort === true ? null : validPortBinding(target);
  const data = await read(file);
  const previous = binding ? data.applications.find(item => item.id === application.id)?.services?.find(item => item.id === `launcher-${target.id}`)?.assignment : null;
  const candidates = [previous || original];
  let conflicts = [], conflictsReason = '';
  for (let attempt = 0; attempt < 24; attempt++) {
    const port = candidates.at(-1);
    if (!Number.isInteger(port)) {
      conflicts = await acquireTargetPorts(file, application, target);
      return { target, originalPort: null, selectedPort: null, reassigned: false, reason: '', conflicts };
    }
    const candidate = port === original ? target : withPort(target, port);
    // Discovery can include several services. Only a single, explicitly bound
    // port may move; other service requirements must still pass the normal check.
    const configured = { ...application, portServices: (application.portServices || []).map(item => item.port === original ? { ...item, port } : item) };
    conflicts = await acquireTargetPorts(file, configured, candidate);
    if (!conflicts.length) return { target: candidate, originalPort: original, selectedPort: port, reassigned: port !== original, reason: port !== original ? (attempt ? conflictsReason : 'Reused the saved Dreamer port assignment.') : '', conflicts: [] };
    if (!binding) break;
    if (conflicts.some(item => item.port !== port)) break;
    conflictsReason += `${conflictsReason ? ' ' : ''}${conflicts.map(item => `Port ${item.port}: ${item.reason}`).join(' ')}`;
    const suggested = await recommendPort(data, Math.max(1024, port + 1));
    if (!suggested || candidates.includes(suggested)) break;
    candidates.push(suggested);
  }
  return { target, originalPort: original, selectedPort: null, reassigned: false, conflicts: await Promise.all(conflicts.map(async item => ({ ...item, recommendation: item.recommendation || await recommendPort(data, (item.port || original || 3000) + 1) }))) };
}

async function saveTargetAssignment(file, application, target, selectedPort, reason = '') {
  if (!Number.isInteger(selectedPort) || !validPortBinding(target)) return;
  return serializedUpdate(file, data => {
  let row = data.applications.find(item => item.id === application.id);
  if (!row) { row = { id: application.id, name: application.name, path: application.path, services: [] }; data.applications.push(row); }
  const id = `launcher-${target.id}`;
  for (const service of row.services || []) if (service.port === targetPort(target) && service.id !== id) { service.assignment = selectedPort; service.reason = reason; }
  row.services = (row.services || []).filter(item => item.id !== id);
  row.services.push({ id, service: target.name || 'Launcher', port: targetPort(target), assignment: selectedPort, reason, source: 'Dreamer launcher binding', sharedKey: null, status: 'assigned' });
  return data;
  });
}

async function pruneLauncherAssignments(file, applicationId, removedIds) {
  const ids = new Set(removedIds.filter(Boolean).map(id => `launcher-${id}`));
  if (!ids.size) return;
  return serializedUpdate(file, data => {
    const row = data.applications.find(item => item.id === applicationId);
    if (row) row.services = (row.services || []).filter(item => !(ids.has(item.id) && item.source === 'Dreamer launcher binding'));
    return data;
  });
}

async function inspectApplicationPorts(file, application) {
  const data = await read(file), savedServices = data.applications.find(item => item.id === application.id)?.services || [];
  const services = normalizeServices(application.portServices || application.launcherDiscovery?.ports).map(service => {
    const saved = savedServices.find(item => item.id === service.id) || savedServices.find(item => item.id?.startsWith('launcher-') && item.port === service.port);
    return { ...service, assignment: saved?.assignment || null, reason: saved?.reason || '' };
  });
  for (const saved of savedServices)
    if (saved.id?.startsWith('launcher-') && saved.assignment && saved.assignment !== saved.port && !services.some(item => item.port === saved.port)) services.push({ ...saved, service: `${saved.service} (Dreamer assignment)` });
  const rows = [];
  for (const service of services) {
    const other = conflictFor(data, application.id, service), availability = await portAvailable(service.assignment || service.port);
    rows.push({ ...service, availability: availability.available ? 'available' : availability.code === 'EADDRINUSE' ? 'occupied' : 'unavailable', error: availability.available ? '' : availability.message, conflict: other ? { applicationId: other.application.id, applicationName: other.application.name, service: other.other.service } : null, recommendation: other || !availability.available ? await recommendPort(data, service.port + 1) : null });
  }
  return rows;
}

async function checkTargetPorts(file, application, target) {
  const data = await read(file), candidates = [];
  const readiness = target?.readiness;
  if (readiness?.type === 'tcp') candidates.push({ id: `readiness-${target.id || target.name}`, service: target.name || 'Launcher readiness', port: readiness.port, sharedKey: target.sharedKey || null });
  if (readiness?.type === 'http') { try { candidates.push({ id: `readiness-${target.id || target.name}`, service: target.name || 'Launcher readiness', port: Number(new URL(readiness.url).port || (readiness.url.startsWith('https:') ? 443 : 80)), sharedKey: target.sharedKey || null }); } catch {} }
  for (const service of normalizeServices(application.portServices || [])) candidates.push(service);
  const unique = [...new Map(candidates.filter(item => Number.isInteger(item.port) && item.port > 0 && item.port <= 65535).map(item => [item.port, item])).values()];
  const conflicts = [];
  for (const service of unique) {
    const other = conflictFor(data, application.id, service);
    if (other) conflicts.push({ port: service.port, service: service.service, reason: `Assigned to ${other.application.name} (${other.other.service}).`, applicationId: other.application.id, recommendation: await recommendPort(data, service.port + 1) });
    if (!service.sharedKey) {
      const availability = await portAvailable(service.port);
      if (!availability.available) conflicts.push({ port: service.port, service: service.service, reason: availability.code === 'EADDRINUSE' ? 'Port is already occupied by a running service.' : `Port availability could not be confirmed: ${availability.message}`, recommendation: await recommendPort(data, service.port + 1) });
    }
  }
  return conflicts;
}

async function acquireTargetPorts(file, application, target) {
  const candidates = [];
  const readiness = target?.readiness;
  if (readiness?.type === 'tcp') candidates.push({ service: target.name || 'Launcher readiness', port: readiness.port, sharedKey: target.sharedKey || null });
  if (readiness?.type === 'http') { try { candidates.push({ service: target.name || 'Launcher readiness', port: Number(new URL(readiness.url).port || (readiness.url.startsWith('https:') ? 443 : 80)), sharedKey: target.sharedKey || null }); } catch {} }
  for (const service of normalizeServices(application.portServices || [])) candidates.push(service);
  const unique = [...new Map(candidates.filter(item => Number.isInteger(item.port) && item.port > 0 && item.port <= 65535).map(item => [item.port, item])).values()];
  const owner = String(application.id), claimed = [];
  for (const item of unique) {
    const current = reservations.get(item.port);
    if (current && current.owner !== owner && !(item.sharedKey && current.sharedKey === item.sharedKey)) {
      for (const port of claimed) if (reservations.get(port)?.owner === owner) reservations.delete(port);
      return [{ port: item.port, service: item.service, reason: `Already reserved by another Dreamer launch (${current.owner}).` }];
    }
    if (!current) { reservations.set(item.port, { owner, sharedKey: item.sharedKey }); claimed.push(item.port); }
  }
  const data = await read(file), errors = [];
  for (const item of unique) {
    const other = conflictFor(data, owner, item);
    if (other && !(item.sharedKey && other.other.sharedKey === item.sharedKey)) errors.push({ port: item.port, service: item.service, reason: `Assigned to ${other.application.name} (${other.other.service}).` });
    if (!item.sharedKey) {
      const availability = await portAvailable(item.port);
      if (!availability.available) errors.push({ port: item.port, service: item.service, reason: availability.code === 'EADDRINUSE' ? 'Port is already occupied by a running service.' : `Port availability could not be confirmed: ${availability.message}` });
    }
  }
  if (errors.length) releaseTargetPorts(owner);
  return errors;
}

function releaseTargetPorts(applicationId) {
  const owner = String(applicationId);
  for (const [port, reservation] of reservations) if (reservation.owner === owner) reservations.delete(port);
}

module.exports = { read, write, syncApplication, removeApplication, inspectApplicationPorts, checkTargetPorts, acquireTargetPorts, releaseTargetPorts, portAvailable, recommendPort, targetPort, validPortBinding, withPort, prepareTargetPorts, saveTargetAssignment, pruneLauncherAssignments };
