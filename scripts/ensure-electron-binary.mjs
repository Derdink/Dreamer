import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const packageDirectory = path.resolve('node_modules', 'electron');
const metadata = JSON.parse(fs.readFileSync(path.join(packageDirectory, 'package.json'), 'utf8'));
const binaryName = process.platform === 'win32' ? 'electron.exe' : 'electron';
const binaryPath = path.join(packageDirectory, 'dist', binaryName);
const versionPath = path.join(packageDirectory, 'dist', 'version');
const installedVersion = fs.existsSync(versionPath) ? fs.readFileSync(versionPath, 'utf8').trim().replace(/^v/, '') : '';

if (installedVersion === metadata.version && fs.existsSync(binaryPath)) process.exit(0);

console.log(`Installing the pinned Electron ${metadata.version} binary into this Dreamer checkout.`);
const installer = path.join(packageDirectory, 'install.js');
const result = spawnSync(process.execPath, [installer], { stdio: 'inherit', windowsHide: true });
if (result.error) {
  console.error(`Could not start Electron's local binary installer: ${result.error.message}`);
  process.exit(1);
}
if (result.status !== 0) {
  console.error(`Electron ${metadata.version} could not be downloaded or verified. Check network access, then rerun this command. No system runtime was changed.`);
  process.exit(result.status ?? 1);
}

const verifiedVersion = fs.existsSync(versionPath) ? fs.readFileSync(versionPath, 'utf8').trim().replace(/^v/, '') : '';
if (verifiedVersion !== metadata.version || !fs.existsSync(binaryPath)) {
  console.error(`Electron binary verification failed: expected ${metadata.version}, found ${verifiedVersion || 'missing'}.`);
  process.exit(1);
}
console.log(`Electron ${metadata.version} is ready for this checkout.`);
