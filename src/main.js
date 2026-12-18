const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { createConnector } = require('./connect');
const discover = require('./discover');

let connector;

function createWindow() {
  const win = new BrowserWindow({
    width: 1500,
    height: 940,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#161616',
    title: 'Media Server Wallpapers',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'index.html'));
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Timed out - machine not reachable')), ms)),
  ]);
}

async function isDirectory(dir) {
  const stat = await withTimeout(fs.promises.stat(dir), 8000);
  return stat.isDirectory();
}

ipcMain.handle('show:open', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const res = await dialog.showOpenDialog(win, {
    filters: [{ name: 'Wallpaper show', extensions: ['json'] }],
    properties: ['openFile'],
  });
  if (res.canceled || !res.filePaths.length) return null;
  const file = res.filePaths[0];
  return { path: file, data: JSON.parse(await fs.promises.readFile(file, 'utf8')) };
});

ipcMain.handle('show:save', async (e, data, suggestedName) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const res = await dialog.showSaveDialog(win, {
    defaultPath: suggestedName,
    filters: [{ name: 'Wallpaper show', extensions: ['json'] }],
  });
  if (res.canceled || !res.filePath) return null;
  await fs.promises.writeFile(res.filePath, JSON.stringify(data, null, 2), 'utf8');
  return res.filePath;
});

ipcMain.handle('autosave:read', async () => {
  try {
    return JSON.parse(await fs.promises.readFile(path.join(app.getPath('userData'), 'last-show.json'), 'utf8'));
  } catch {
    return null;
  }
});

ipcMain.handle('autosave:write', async (e, data) => {
  await fs.promises.writeFile(path.join(app.getPath('userData'), 'last-show.json'), JSON.stringify(data), 'utf8');
});

ipcMain.handle('folder:choose', async (e, title) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const res = await dialog.showOpenDialog(win, { title, properties: ['openDirectory', 'createDirectory'] });
  if (res.canceled || !res.filePaths.length) return null;
  return res.filePaths[0];
});

ipcMain.handle('folder:check', async (e, dir) => {
  if (!dir) return { ok: false, error: 'No folder set', steps: [] };
  const c = await connector.prepare(dir);
  if (!c.ok) return c;
  try {
    return (await isDirectory(c.dir)) ? { ok: true, steps: c.steps } : { ok: false, error: 'Not a folder', steps: c.steps };
  } catch (err) {
    return { ok: false, error: err.code === 'ENOENT' ? 'Folder not found' : err.message, steps: c.steps };
  }
});

// Writes into an existing folder only; never creates folders.
ipcMain.handle('file:write', async (e, dir, name, bytes) => {
  if (!dir) return { ok: false, error: 'No folder set', steps: [] };
  const c = await connector.prepare(dir);
  if (!c.ok) return c;
  try {
    if (!(await isDirectory(c.dir))) return { ok: false, error: 'Not a folder', steps: c.steps };
    const target = path.join(c.dir, path.basename(name));
    await withTimeout(fs.promises.writeFile(target, Buffer.from(bytes)), 15000);
    return { ok: true, path: target, steps: c.steps };
  } catch (err) {
    return { ok: false, error: err.code === 'ENOENT' ? 'Folder not found' : err.message, steps: c.steps };
  }
});

ipcMain.handle('folder:connect', async (e, dir) => {
  if (!dir) return { ok: false, error: 'No folder set', steps: [] };
  const c = await connector.prepare(dir);
  if (c.ok) await shell.openPath(c.dir);
  return c;
});

ipcMain.handle('folder:reveal', async (e, dir) => {
  if (dir) await shell.openPath(dir);
});

let scanState = null;

ipcMain.handle('net:interfaces', () => discover.listInterfaces());

ipcMain.handle('net:scan', async (e, address, prefix) => {
  if (scanState) return { ok: false, error: 'A scan is already running' };
  const state = { cancelled: false };
  scanState = state;
  const send = (ch, data) => { if (!e.sender.isDestroyed()) e.sender.send(ch, data); };
  let last = 0;
  try {
    const res = await discover.scan({
      address,
      prefix,
      isCancelled: () => state.cancelled,
      onFound: (host) => send('net:scan-found', host),
      onProgress: (sent, total, found) => {
        const now = Date.now();
        if (now - last > 200 || sent === total) { last = now; send('net:scan-progress', { sent, total, found }); }
      },
    });
    return { ok: true, cancelled: state.cancelled, ...res };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    scanState = null;
  }
});

ipcMain.handle('net:scan-cancel', () => { if (scanState) scanState.cancelled = true; });

app.whenReady().then(() => {
  connector = createConnector({ mountRoot: path.join(app.getPath('userData'), 'mounts') });
  createWindow();
});
app.on('will-quit', () => connector && connector.cleanupSync(execFileSync));
app.on('window-all-closed', () => app.quit());
