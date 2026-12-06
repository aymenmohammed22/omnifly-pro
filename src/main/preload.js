const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  platform: process.platform,
  send: (channel, data) => ipcRenderer.send(channel, data),
  on: (channel, func) => ipcRenderer.on(channel, (event, ...args) => func(...args)),
  invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  savePdf: (options) => ipcRenderer.invoke('save-pdf', options),
  openPath: (filePath) => ipcRenderer.invoke('open-path', filePath),
  showItemInFolder: (filePath) => ipcRenderer.invoke('show-item-in-folder', filePath),
  selectBackupFolder: (defaultPath) => ipcRenderer.invoke('select-backup-folder', defaultPath),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  printSilent: (printerName) => ipcRenderer.invoke('print-silent', printerName),
  getDeviceIdentity: () => ipcRenderer.invoke('get-device-identity'),
  checkOnline: (cloudUrl) => ipcRenderer.invoke('check-online', cloudUrl),
  getLanClientConfig: () => ipcRenderer.invoke('get-lan-client-config'),
  saveLanClientConfig: (cfg) => ipcRenderer.invoke('save-lan-client-config', cfg),
  discoverLanServers: () => ipcRenderer.invoke('discover-lan-servers'),
});
