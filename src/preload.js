const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  platform: process.platform,
  openShow: () => ipcRenderer.invoke('show:open'),
  saveShow: (data, name) => ipcRenderer.invoke('show:save', data, name),
  readAutosave: () => ipcRenderer.invoke('autosave:read'),
  writeAutosave: (data) => ipcRenderer.invoke('autosave:write', data),
  chooseFolder: (title) => ipcRenderer.invoke('folder:choose', title),
  checkFolder: (dir) => ipcRenderer.invoke('folder:check', dir),
  writeFile: (dir, name, bytes) => ipcRenderer.invoke('file:write', dir, name, bytes),
  revealFolder: (dir) => ipcRenderer.invoke('folder:reveal', dir),
  listInterfaces: () => ipcRenderer.invoke('net:interfaces'),
  scanNetwork: (address, prefix) => ipcRenderer.invoke('net:scan', address, prefix),
  cancelScan: () => ipcRenderer.invoke('net:scan-cancel'),
  onScanProgress: (fn) => ipcRenderer.on('net:scan-progress', (e, d) => fn(d)),
  onScanFound: (fn) => ipcRenderer.on('net:scan-found', (e, d) => fn(d)),
  connectFolder: (dir) => ipcRenderer.invoke('folder:connect', dir),
});
