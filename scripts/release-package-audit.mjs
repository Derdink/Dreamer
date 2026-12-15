import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';

const require = createRequire(import.meta.url);
const asar = require('@electron/asar');
const root = process.cwd();
const appPath = path.join(root, 'dist', 'win-unpacked', 'resources', 'app.asar');
const files = asar.listPackage(appPath);
const failures = [];
const archivePath = (value) => value.replaceAll('\\', '/');
const has = (relative) => files.some((file) => archivePath(file) === '/' + relative.replaceAll('\\', '/'));
const mustInclude = [
  'desktop/main.cjs', 'desktop/preload.cjs', 'src/index.js',
  'assets/identity/dreamer.ico', 'assets/sounds/dreamer-intro.wav', 'assets/sounds/dream-ready.wav',
  'assets/fonts/Syne/static/Syne-Medium.ttf', 'assets/fonts/Space_Mono/SpaceMono-Regular.ttf',
  'assets/fonts/Syne/OFL.txt', 'assets/fonts/Space_Mono/OFL.txt', 'docs/dreamer-launcher-spec-v1.md',
];
const missing = mustInclude.filter((file) => !has(file));
if (missing.length) failures.push(...missing.map((file) => `missing bundled asset: ${file}`));
const forbidden = files.filter((file) => /(^|\/)(fixtures|\.git|\.codex-attachments|node_modules)(\/|$)|gallery\.(js|css)$|performance-harness|performance-preload|references\/comparison/i.test(archivePath(file)));
if (forbidden.length) failures.push(`development material packaged: ${forbidden.length} entries`);
const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
if (pkg.version !== '1.0.0') failures.push('package is not version 1.0.0');
const byteMatches = [];
for (const relative of ['assets/sounds/dreamer-intro.wav', 'assets/sounds/dream-ready.wav', 'assets/identity/dreamer.ico']) {
  if (!has(relative)) continue;
  const archived = await asar.extractFile(appPath, relative.replaceAll('/', path.sep));
  const source = await fs.readFile(path.join(root, relative));
  const archivedHash = createHash('sha256').update(archived).digest('hex');
  const sourceHash = createHash('sha256').update(source).digest('hex');
  byteMatches.push({ file: relative, exact: archivedHash === sourceHash, sha256: archivedHash });
  if (archivedHash !== sourceHash) failures.push(`packaged bytes differ from approved source: ${relative}`);
}
const secretNeedles = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bsk-[A-Za-z0-9]{24,}\b/,
];
const textExtensions = new Set(['.js', '.cjs', '.mjs', '.json', '.html', '.css', '.md', '.txt', '.svg']);
const personalHits = [];
const secretHits = [];
for (const archiveName of files) {
  const normalized = archivePath(archiveName);
  if (!textExtensions.has(path.extname(normalized).toLowerCase())) continue;
  const content = (await asar.extractFile(appPath, normalized.slice(1).replaceAll('/', path.sep))).toString('utf8');
  if (/[A-Z]:[\\/]+Users[\\/]+[^\\/\s]+/i.test(content)) personalHits.push(normalized);
  if (secretNeedles.some((pattern) => pattern.test(content))) secretHits.push(normalized);
}
if (personalHits.length) failures.push(`machine-specific path found in ${personalHits.length} packaged text files`);
if (secretHits.length) failures.push(`credential-shaped value found in ${secretHits.length} packaged text files`);
const result = {
  status: failures.length ? 'FAIL' : 'PASS',
  version: pkg.version,
  packagedFiles: files.length,
  requiredOfflineAssetsPresent: missing.length === 0,
  approvedAssetsMatchSource: byteMatches.every((item) => item.exact),
  byteMatches,
  developmentMaterialEntries: forbidden.length,
  personalPathMatches: personalHits.length,
  credentialPatternMatches: secretHits.length,
  failures,
};
console.log(JSON.stringify(result, null, 2));
if (failures.length) process.exitCode = 1;
