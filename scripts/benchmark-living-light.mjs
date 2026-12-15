import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const electron = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const outputDir = path.join(root, 'fixtures', 'living-light-performance');
const runId = new Date().toISOString().replace(/[:.]/g, '-');
const environment = { ...process.env };
delete environment.ELECTRON_RUN_AS_NODE;
const quick = process.argv.includes('--quick');
const probe = process.argv.includes('--probe');
const profile = path.join(outputDir, `profile-${runId}`);
const reportPath = path.join(outputDir, probe ? 'performance-probe-results.json' : quick ? 'performance-quick-results.json' : 'performance-results.json');
await mkdir(profile, { recursive: true });

const childArgs = [root, '--dreamer-performance-harness', `--user-data-dir=${profile}`];
if (quick) childArgs.push('--dreamer-performance-quick');
if (probe) childArgs.push('--dreamer-performance-probe');
const child = spawn(electron, childArgs, {
  cwd: root,
  windowsHide: true,
  env: environment,
  stdio: ['ignore', 'pipe', 'pipe'],
});
console.log(`Started isolated Electron benchmark pid=${child.pid}; mode=${quick ? 'quick' : 'full'}; profile=${profile}`);
let stdout = '', stderr = '';
child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
child.stdout.on('data', chunk => { stdout += chunk; process.stdout.write(chunk.replace(/__DREAMER_PERF_RESULT__.*/, '[performance report emitted]\n')); });
child.stderr.on('data', chunk => { stderr += chunk; process.stderr.write(chunk); });

const exitCode = await new Promise((resolve, reject) => {
  child.once('error', reject);
  child.once('exit', code => resolve(code));
  const timeout = setTimeout(() => child.kill(), 12 * 60 * 1000);
  child.once('exit', () => clearTimeout(timeout));
});
const line = stdout.split(/\r?\n/).find(value => value.startsWith('__DREAMER_PERF_RESULT__'));
if (line) {
  const result = JSON.parse(line.slice('__DREAMER_PERF_RESULT__'.length));
  await writeFile(reportPath, JSON.stringify(result, null, 2));
  console.log(`Saved ${result.results.length} measurements to ${reportPath}`);
} else {
  await writeFile(reportPath, JSON.stringify({ exitCode, stdout, stderr }, null, 2));
  throw new Error(`Electron benchmark ended ${exitCode} without a report. See ${reportPath}`);
}
if (exitCode !== 0) throw new Error(`Electron benchmark exited with code ${exitCode}`);
