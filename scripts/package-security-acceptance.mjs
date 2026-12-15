import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verificationPackage, runHiddenShellProbe, prepareShellFixture } from './verification-package.mjs';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const packageRoot = verificationPackage(root, require('electron/package.json').version);
const exe = path.join(packageRoot, 'Dreamer.exe');
const fixtureRoot = path.join(packageRoot, 'dreamer-security-fixtures', 'living-light-performance');
const profile = path.join(fixtureRoot, 'desktop-shell-profile');
await fs.access(exe);
await prepareShellFixture(path.join(packageRoot, 'dreamer-security-fixtures', 'living-light-performance'));

const env = { ...process.env, DREAMER_DIAGNOSTIC_VISIBLE: '0' };
delete env.ELECTRON_RUN_AS_NODE;
const { code, stdout, stderr, probe } = await runHiddenShellProbe(exe, ['--dreamer-performance-shell-hidden'], { cwd: packageRoot, env });
const line = stdout.split(/\r?\n/).find(value => value.startsWith('__DREAMER_SHELL_RESULT__'));
if (!line || code !== 0) {
  const failure = { electron: '45.7.0', packaged: true, status: 'FAIL', exitCode: code, executable: exe, isolatedProfile: profile, stdout, stderr, probe, note: 'Process failed before producing renderer acceptance data; no screenshots or UI assertions are claimed.' };
  await fs.writeFile(path.join(root, 'fixtures', 'security', 'packaged-electron-acceptance.json'), JSON.stringify(failure, null, 2));
  console.error(JSON.stringify(failure, null, 2));
  process.exitCode = 1;
} else {
const result = JSON.parse(line.slice('__DREAMER_SHELL_RESULT__'.length));
assert.equal(result.before?.total, 20);
assert.equal(result.before?.visible, 20);
assert.equal(result.after?.total, 20);
assert.equal(result.after?.visible, 20);
assert.equal(result.light?.visible, 20);
assert.equal(probe?.dark?.changed, true, JSON.stringify(probe));
assert.equal(probe?.light?.changed, true, JSON.stringify(probe));
assert.equal(probe?.lightTheme, true, JSON.stringify(probe));
assert.equal(probe?.cards, 20);
assert.equal(result.interaction?.scrolled, true);
for (const image of [path.join(fixtureRoot, 'desktop-shell.png'), path.join(fixtureRoot, 'desktop-shell-light.png')]) {
  const stat = await fs.stat(image);
  assert.ok(stat.size > 1000, `Electron capture is unexpectedly small: ${image}`);
}
const report = { electron: '45.7.0', packaged: true, isolatedProfile: profile, status: 'PASS', visibleCards: result.after.visible, interaction: { scroll: result.interaction.scrolled, hoverAfterFrame: probe }, minimized: 'UNTESTED: hidden offscreen window', screenshotNote: 'Legacy shell screenshot labels do not verify theme; the probe checks the actual theme state.', screenshots: [path.join(fixtureRoot, 'desktop-shell.png'), path.join(fixtureRoot, 'desktop-shell-light.png')], sound: 'Muted in disposable profile; packaged WAV presence/hash verified separately', stdout: stdout.split(/\r?\n/).filter(value => value && !value.startsWith('__DREAMER_SHELL_RESULT__')) };
await fs.writeFile(path.join(root, 'fixtures', 'security', 'packaged-electron-acceptance.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
}
