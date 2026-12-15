const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('performanceHost', {
  processMetrics: () => ipcRenderer.invoke('performance:process-metrics'),
  capture: name => ipcRenderer.invoke('performance:capture', name),
  complete: report => ipcRenderer.invoke('performance:complete', report),
});
