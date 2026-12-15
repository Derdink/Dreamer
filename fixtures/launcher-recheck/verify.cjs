const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { discoverProject } = require('../../desktop/launcher-discovery.cjs');
const { reconcileSavedTargets, reconcileLaunchers } = require('../../desktop/launcher-reconcile.cjs');

(async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dreamer-recheck-'));
  const results = [];
  const target = (id, command = process.execPath) => ({ id, name: id, stage: id === 'live' ? 'live' : 'beta', kind: 'process', command, args: ['server.cjs'], cwd: '.', readiness: { type: 'tcp', host: '127.0.0.1', port: 49123 }, shutdown: { mode: 'process-tree' } });
  const manifest = targets => ({ manifestVersion: 1, name: 'Fixture', defaultLauncherId: 'live', targets });
  try {
    await fs.writeFile(path.join(root, 'dreamer.json'), JSON.stringify(manifest([target('live'), target('beta')])));
    let discovery = await discoverProject(root);
    assert.equal(discovery.manifestStatus, 'valid');
    let app = { path: root, targets: [...discovery.targets.map(item => ({ ...item, dreamerAccepted: true })), { ...discovery.targets[0], id: 'stale', name: 'Stale', default: false }] };
    app.targets[0].readiness = { port: 49123, host: '127.0.0.1', type: 'tcp' };
    let result = reconcileSavedTargets(app, discovery);
    assert.deepEqual(result.removed.map(item => item.id), ['stale']);
    assert.equal(result.targets.length, 2);
    results.push('valid manifest removes an absent saved launcher');

    await fs.writeFile(path.join(root, 'dreamer.json'), JSON.stringify(manifest([target('live')])));
    discovery = await discoverProject(root);
    app.targets = result.targets;
    result = reconcileSavedTargets(app, discovery);
    assert.deepEqual(result.removed.map(item => item.id), ['beta']);
    assert.equal(result.targets[0].id, 'live');
    assert.equal(result.targets[0].default, true);
    results.push('removed manifest target disappears and Live stays default');

    await fs.writeFile(path.join(root, 'dreamer.json'), JSON.stringify(manifest([target('live', 'changed-command')])));
    discovery = await discoverProject(root);
    app.targets = result.targets;
    result = reconcileSavedTargets(app, discovery);
    assert.equal(result.targets.length, 0);
    assert.deepEqual(result.removed.map(item => item.id), ['live']);
    assert.deepEqual(reconcileLaunchers({ ...app, targets: result.targets }, discovery).proposals.map(item => item.id), ['live']);
    results.push('changed command requires new acceptance');

    await fs.writeFile(path.join(root, 'dreamer.json'), '{ invalid json');
    discovery = await discoverProject(root);
    result = reconcileSavedTargets(app, discovery);
    assert.equal(result.reliable, false);
    assert.equal(result.targets.length, 1);
    results.push('malformed manifest preserves saved launchers');

    await fs.rm(path.join(root, 'dreamer.json'));
    await fs.writeFile(path.join(root, 'Run-Dev.cmd'), '@echo off\nnode server.js\n');
    discovery = await discoverProject(root);
    assert(discovery.targets.length);
    app.targets = [{ ...discovery.targets[0], dreamerAccepted: true }, { ...discovery.targets[0], id: 'old-script', default: false }];
    result = reconcileSavedTargets(app, discovery);
    assert.equal(result.targets.length, 1);
    assert.deepEqual(result.removed.map(item => item.id), ['old-script']);
    results.push('script discovery removes an absent saved launcher');

    await fs.rm(path.join(root, 'Run-Dev.cmd'));
    discovery = await discoverProject(root);
    app.targets = result.targets;
    result = reconcileSavedTargets(app, discovery);
    assert.equal(result.targets.length, 0);
    assert.equal(result.removed.length, 1);
    results.push('removing the last startup script clears the last saved launcher');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
  console.log(JSON.stringify(results, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
