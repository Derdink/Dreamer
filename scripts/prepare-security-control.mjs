import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { build, Platform } = require('electron-builder');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (process.platform !== 'win32') throw new Error('The Windows security control must be built on Windows.');
const version = require('electron/package.json').version;
await build({
  projectDir: path.join(root, 'fixtures', 'security', 'diagnostics', 'minimal'),
  targets: Platform.WINDOWS.createTarget('dir'),
  config: {
    appId: 'com.dreamer.test.control', productName: 'Dreamer Electron Control',
    electronVersion: version, electronDist: path.join(root, 'node_modules', 'electron', 'dist'),
    npmRebuild: false,
    directories: { output: path.join(root, 'fixtures', 'security', 'diagnostics', 'minimal-package') },
    files: ['main.cjs', 'index.html', 'package.json'],
    win: { executableName: 'Dreamer Electron Control', signAndEditExecutable: false },
  },
});
