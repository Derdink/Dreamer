import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const root = process.cwd();
const targets = [
  ['Dreamer.exe', 'dist/win-unpacked/Dreamer.exe'],
  ['app.asar', 'dist/win-unpacked/resources/app.asar'],
  ['dreamer.ico', 'dist/win-unpacked/resources/dreamer.ico'],
  ['Dreamer-Setup-1.0.0.exe', 'dist/Dreamer-Setup-1.0.0.exe'],
  ['Dreamer-1.0.0.cdx.json', 'docs/release/Dreamer-1.0.0.cdx.json'],
];
const artifacts = [];
for (const [name, relative] of targets) {
  const absolute = path.join(root, relative);
  const data = await fs.readFile(absolute).catch(() => null);
  artifacts.push({
    name,
    path: relative.replaceAll('\\', '/'),
    status: data ? 'PRESENT' : 'NOT BUILT',
    bytes: data?.length ?? null,
    sha256: data ? createHash('sha256').update(data).digest('hex') : null,
  });
}
const exe = artifacts.find((artifact) => artifact.name === 'Dreamer.exe');
const asar = artifacts.find((artifact) => artifact.name === 'app.asar');
const manifest = {
  version: '1.0.0',
  electron: '45.7.0',
  buildFingerprint: asar?.sha256?.slice(0, 16) ?? null,
  generatedAt: new Date().toISOString(),
  artifacts,
  windowsSigning: 'unsigned; no signing identity configured',
};
const output = path.join(root, 'fixtures', 'release-prep');
await fs.mkdir(output, { recursive: true });
await fs.writeFile(path.join(output, 'artifacts-1.0.0.json'), JSON.stringify(manifest, null, 2) + '\n');
await fs.writeFile(
  path.join(output, 'SHA256SUMS-1.0.0.txt'),
  artifacts.filter((artifact) => artifact.sha256).map((artifact) => `${artifact.sha256}  ${artifact.path}`).join('\n') + '\n',
);
console.log(JSON.stringify({ version: manifest.version, buildFingerprint: manifest.buildFingerprint, artifacts }, null, 2));
