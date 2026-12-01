// Desktop app: what the page (app.js) is allowed to ask the Electron main process for.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('backend', {
  chooseFile: (kind, title, currentPath, extensions) => ipcRenderer.invoke('choose-file', kind, title, currentPath, extensions),
  openFile: (filePath) => ipcRenderer.invoke('open-file', filePath),
  downloadMaps: (filePath) => ipcRenderer.invoke('download-maps', filePath),
  cookieStatus: () => ipcRenderer.invoke('cookie-status'),
  saveCookie: (value) => ipcRenderer.invoke('cookie-save', value),
  forgetCookie: () => ipcRenderer.invoke('cookie-forget'),
  sortLinks: (text) => ipcRenderer.invoke('sort-links', text),
  fileInfo: (where) => ipcRenderer.invoke('file-info', where),
  startRun: (options) => ipcRenderer.invoke('start-run', options),
  stopRun: () => ipcRenderer.invoke('stop-run'),
  openLogsFolder: () => ipcRenderer.invoke('open-logs-folder'),
  saveText: (filePath, text) => ipcRenderer.invoke('save-text', filePath, text),
  onRunEvent: (handler) => ipcRenderer.on('run-event', (event, type, data) => handler(type, data)),
});
