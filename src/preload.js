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
  connectFolder: (dir) => ipcRenderer.invoke('folder:connect', dir),
});
