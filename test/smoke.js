// Run: electron test/smoke.js <outDir>
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const out = process.argv[process.argv.length - 1];
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.whenReady().then(async () => {
  require('../src/main.js');
  const win = new BrowserWindow({
    width: 1500, height: 940, show: false,
    webPreferences: { preload: path.join(__dirname, '../src/preload.js'), contextIsolation: true },
  });
  await win.loadFile(path.join(__dirname, '../src/index.html'));
  await new Promise((r) => setTimeout(r, 1500));
  const result = await win.webContents.executeJavaScript(`(async () => {
    const show = EXAMPLES.passionShow();
    const met = WP.measureShow(document.createElement('canvas').getContext('2d'), show);
    const files = [];
    const variants = [[1920,1080,'auto'],[1920,1200,'auto'],[3840,2160,'auto'],[2560,1440,'100']];
    for (const [w,h,sc] of variants) {
      show.display = { width: w, height: h, scaling: sc };
      for (const [i, m] of show.machines.entries()) {
        if (w !== 1920 || h !== 1080) { if (i !== 7) continue; }
        const c = document.createElement('canvas');
        WP.drawWallpaper(c, show, m, met);
        files.push({ name: w+'x'+h+'_'+sc+'_'+(i+1)+'.png', data: c.toDataURL('image/png') });
      }
    }
    return { files, met };
  })()`);
  fs.mkdirSync(out, { recursive: true });
  for (const f of result.files) fs.writeFileSync(path.join(out, f.name), Buffer.from(f.data.split(',')[1], 'base64'));
  console.log('metrics', JSON.stringify(result.met));
  console.log("ui", await win.webContents.executeJavaScript(`window.confirm = () => true; document.getElementById('btnExample').click(); const ms = document.querySelectorAll('#machines .machine'); ms[ms.length-1].dispatchEvent(new MouseEvent('mousedown')); document.getElementById('showName').value + ' ' + ms.length;`));
  await new Promise((r) => setTimeout(r, 800));
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(out, 'ui.png'), img.toPNG());
  fs.rmSync('/tmp/deploytest', { recursive: true, force: true });
  ['passion-dir', 'passion-act1', 'passion-media'].forEach((d) => fs.mkdirSync('/tmp/deploytest/' + d, { recursive: true }));
  await win.webContents.executeJavaScript(`(() => {
    const el = document.getElementById('optDeploy');
    el.value = '/tmp/deploytest/{pcname}';
    el.dispatchEvent(new Event('input'));
    document.getElementById('btnSendAll').click();
  })()`);
  await new Promise((r) => setTimeout(r, 3000));
  console.log(await win.webContents.executeJavaScript(`document.getElementById('log').innerText`));
  console.log('deployed:', fs.readdirSync('/tmp/deploytest', { recursive: true }).join(', '));
  console.log('done', result.files.length);
  app.quit();
});
