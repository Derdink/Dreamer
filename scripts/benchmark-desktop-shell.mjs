import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const electron = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const fixture = path.join(root, 'fixtures', 'living-light-performance');
const profile = path.join(fixture, 'desktop-shell-profile');
const hidden = process.argv.includes('--hidden');
await mkdir(profile, { recursive: true });
const forms = ['01', '02', '15', '16', '17', '18'];
const applications = Array.from({ length: 20 }, (_, index) => ({
  id: `shell-perf-${String(index + 1).padStart(2, '0')}`,
  name: `Perf Fixture ${String(index + 1).padStart(2, '0')}`,
  path: path.join(fixture, 'safe-projects', `project-${index + 1}`),
  version: '1.0.0',
  git: { commit: 'fixture' },
  background: forms[index % forms.length],
  targets: [],
}));
await writeFile(path.join(profile, 'applications.json'), JSON.stringify(applications, null, 2));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(electron, [root, hidden ? '--dreamer-performance-shell-hidden' : '--dreamer-performance-shell'], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
let stdout = '', stderr = '';
child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
child.stdout.on('data', part => { stdout += part; process.stdout.write(part); });
child.stderr.on('data', part => { stderr += part; process.stderr.write(part); });
const code = await new Promise((resolve, reject) => {
  child.once('error', reject);
  child.once('exit', resolve);
  const timeout = setTimeout(() => child.kill(), 30000);
  child.once('exit', () => clearTimeout(timeout));
});
const line = stdout.split(/\r?\n/).find(part => part.startsWith('__DREAMER_SHELL_RESULT__'));
if (!line || code !== 0) throw new Error(`Desktop shell performance run failed (exit ${code}). See fixture profile. ${stderr}`);
const result = JSON.parse(line.slice('__DREAMER_SHELL_RESULT__'.length));
await writeFile(path.join(fixture, 'desktop-shell-results.json'), JSON.stringify(result, null, 2));
const passed = result.interaction?.hover && result.interaction?.scrolled && result.before?.total === 20 && result.before?.visible === 20 && (hidden || (result.minimized?.hidden === true && result.minimized?.metrics?.pendingFrames === 0)) && result.after?.total === 20 && result.after?.visible === 20 && result.after?.pendingFrames === 1 && result.light?.visible === 20;
const frameBudget = result.after?.frameP95 <= 16.7 && result.light?.frameP95 <= 16.7;
console.log(`Actual shell${hidden ? ' (hidden offscreen)' : ''}: ${passed ? 'MEASURED' : 'CHECK'}; dark ${result.after?.fps?.toFixed(1)} FPS / ${result.after?.frameP95?.toFixed(1)} ms p95, light ${result.light?.fps?.toFixed(1)} FPS / ${result.light?.frameP95?.toFixed(1)} ms p95; frame target=${frameBudget ? 'met' : 'not met'}; 20 visible; hover=${result.interaction?.hover}, scroll=${result.interaction?.scrolled}; minimize=${hidden ? 'not tested' : `${result.minimized?.hidden} / ${result.minimized?.metrics?.pendingFrames} pending RAF`}; fixture registry only.`);
if (!passed) process.exitCode = 1;
