// Desktop app: what the page (app.js) is allowed to ask the Electron main process for.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('backend', {
  chooseFile: (kind, title, currentPath, extensions) => ipcRenderer.invoke('choose-file', kind, title, currentPath, extensions),
  openFile: (filePath) => ipcRenderer.invoke('open-file', filePath),
  downloadMaps: (filePath) => ipcRenderer.invoke('download-maps', filePath),
  scanSource: (where) => ipcRenderer.invoke('scan-source', where),
  // a file or folder dropped on the window: where it is on this computer
  pathOf: (file) => webUtils.getPathForFile(file),
  startRun: (options) => ipcRenderer.invoke('start-run', options),
  stopRun: () => ipcRenderer.invoke('stop-run'),
  openLogsFolder: () => ipcRenderer.invoke('open-logs-folder'),
  saveText: (filePath, text) => ipcRenderer.invoke('save-text', filePath, text),
  onRunEvent: (handler) => ipcRenderer.on('run-event', (event, type, data) => handler(type, data)),
});
