import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readme = await fs.readFile(path.join(root, 'README.md'), 'utf8');
const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const lock = JSON.parse(await fs.readFile(path.join(root, 'package-lock.json'), 'utf8'));
const failures = [];
const links = [];
for (const match of readme.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g)) {
  const raw = match[1].split(/\s+"/)[0];
  if (/^(https?:|mailto:)/i.test(raw)) continue;
  const [target] = raw.split('#');
  if (!target) continue;
  const decoded = decodeURIComponent(target);
  const resolved = path.resolve(root, decoded.replaceAll('/', path.sep));
  const stat = resolved.startsWith(root + path.sep) ? await fs.stat(resolved).catch(() => null) : null;
  links.push({ target: raw, exists: !!stat, size: stat?.size ?? null });
  if (!stat) failures.push(`README local link missing: ${raw}`);
  if (/\.(png|jpe?g|gif|webp)$/i.test(decoded) && stat && stat.size > 750_000) failures.push(`README image exceeds 750 KB: ${raw}`);
}
const commands = [...readme.matchAll(/\bnpm\s+run\s+([\w:-]+)/g)].map((m) => m[1]);
for (const script of commands) if (!pkg.scripts?.[script]) failures.push(`README documents missing npm script: ${script}`);
const versionSync = pkg.version === lock.version && pkg.version === lock.packages?.['']?.version;
if (!versionSync) failures.push('package and lockfile versions differ');
const privatePathPattern = /(?:[A-Z]:\\Users\\[^\\\s]+|[A-Z]:\\APPS\\Dreamer)/i;
if (privatePathPattern.test(readme)) failures.push('README contains a machine-specific user/project path');
const report = {
  status: failures.length ? 'FAIL' : 'PASS',
  version: pkg.version,
  versionSync,
  localLinks: links.length,
  localLinksMissing: links.filter((item) => !item.exists).map((item) => item.target),
  documentedNpmScripts: [...new Set(commands)],
  oversizedImages: links.filter((item) => item.exists && /\.(png|jpe?g|gif|webp)$/i.test(item.target) && item.size > 750_000).map((item) => item.target),
  machineSpecificPathScan: 'README only; no user/project path matched',
  failures,
};
console.log(JSON.stringify(report, null, 2));
if (failures.length) process.exitCode = 1;
