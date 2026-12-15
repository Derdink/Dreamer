const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const checkpointPath = process.env.DREAMER_DIAGNOSTIC_CHECKPOINT;
function checkpoint(stage, detail = '') {
  if (!checkpointPath) return;
  fs.appendFileSync(checkpointPath, `${new Date().toISOString()} ${stage}${detail ? ` ${detail}` : ''}\n`);
}

checkpoint('main-module');
app.on('render-process-gone', (_event, _contents, details) => checkpoint('render-process-gone', JSON.stringify(details)));
app.on('child-process-gone', (_event, details) => checkpoint('child-process-gone', JSON.stringify(details)));
app.on('gpu-process-crashed', (_event, killed) => checkpoint('gpu-process-crashed', String(killed)));

app.whenReady().then(() => {
  checkpoint('app-ready', `electron=${process.versions.electron} chrome=${process.versions.chrome} arch=${process.arch}`);
  const window = new BrowserWindow({ width: 480, height: 320, show: false, webPreferences: { sandbox: process.env.DREAMER_DIAGNOSTIC_DISABLE_RENDERER_SANDBOX !== '1', contextIsolation: true, nodeIntegration: false } });
  window.webContents.once('did-finish-load', () => checkpoint('renderer-ready'));
  window.webContents.once('render-process-gone', (_event, details) => checkpoint('renderer-gone', JSON.stringify(details)));
  window.loadFile(path.join(__dirname, 'index.html')).catch(error => checkpoint('load-error', error.message));
  if (process.env.DREAMER_DIAGNOSTIC_VISIBLE === '1') window.show();
  const closeAfter = Number(process.env.DREAMER_DIAGNOSTIC_CLOSE_MS) || 2500;
  setTimeout(() => { checkpoint('controlled-exit'); app.quit(); }, closeAfter).unref();
});

app.on('window-all-closed', () => app.quit());
process.on('uncaughtException', error => checkpoint('uncaughtException', error.stack || error.message));
process.on('unhandledRejection', error => checkpoint('unhandledRejection', String(error?.stack || error)));
