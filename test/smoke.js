// Run: electron test/smoke.js <outDir>
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const out = process.argv[process.argv.length - 1];
app.commandLine.appendSwitch('force-device-scale-factor', '1');

async function connectorTests() {
  const assert = require('assert');
  const { createConnector, parseShare } = require('../src/connect.js');
  const fake = (handler) => {
    const calls = [];
    const run = async (cmd, args) => { calls.push([cmd, ...args].join(' ')); return (handler && handler(cmd, args, calls)) || { ok: true, stdout: '', stderr: '' }; };
    return { run, calls };
  };
  const fail = (code, text) => ({ ok: false, code: 2, stdout: '', stderr: `System error ${code} has occurred.\n\n${text || ''}` });
  const win = (h) => { const f = fake(h); return { f, c: createConnector({ platform: 'win32', run: f.run, net: 'net', probe: async () => true }) }; };
  const mac = (h) => { const f = fake(h); return { f, c: createConnector({ platform: 'darwin', run: f.run, mountRoot: '/m', mkdir: async () => {}, probe: async () => true }) }; };
  const dir = '\\\\192.168.10.201\\d3 Projects';
  const tests = {
    'parse share paths': async () => {
      assert.deepStrictEqual(parseShare('\\\\10.0.0.1\\d3 Projects\\wall'), { host: '10.0.0.1', share: 'd3 Projects', sub: ['wall'], unc: '\\\\10.0.0.1\\d3 Projects' });
      assert.strictEqual(parseShare('smb://10.0.0.1/d3%20Projects').share, 'd3 Projects');
      assert.strictEqual(parseShare('C:\\Users\\x'), null);
      assert.strictEqual(parseShare('/tmp/x'), null);
    },
    'win: guest with blank password first': async () => {
      const { f, c } = win();
      const r = await c.prepare(dir + '\\sub');
      assert.ok(r.ok); assert.strictEqual(r.dir, dir + '\\sub');
      assert.deepStrictEqual(f.calls, ['net use ' + dir + '  /user:guest /persistent:no']);
    },
    'win: other sign-in in the way -> sign out, guest again': async () => {
      let n = 0;
      const { f, c } = win((cmd, args) => {
        if (args[0] === 'use' && args.length === 1) return { ok: true, stdout: 'OK           \\\\192.168.10.201\\d3 Projects   Microsoft Windows Network\nOK           \\\\192.168.10.201\\IPC$   Microsoft Windows Network\nOK      Z:   \\\\other\\share   Microsoft Windows Network\n', stderr: '' };
        if (args.includes('/user:guest') && n++ === 0) return fail(1219);
      });
      const r = await c.prepare(dir);
      assert.ok(r.ok, r.error);
      assert.ok(f.calls.includes('net use ' + dir + ' /delete /y'));
      assert.ok(f.calls.includes('net use \\\\192.168.10.201\\IPC$ /delete /y'));
      assert.ok(!f.calls.some((x) => x.includes('other')), 'must not touch other machines');
      assert.strictEqual(f.calls.filter((x) => x.includes('/user:guest')).length, 2);
    },
    'win: guest refused -> host\\guest': async () => {
      const { f, c } = win((cmd, args) => (args.includes('/user:guest') ? fail(1326) : null));
      const r = await c.prepare(dir);
      assert.ok(r.ok, r.error);
      assert.ok(f.calls.some((x) => x.includes('/user:192.168.10.201\\guest')));
    },
    'win: unreachable -> no retries': async () => {
      const { f, c } = win(() => fail(53));
      const r = await c.prepare(dir);
      assert.ok(!r.ok && /not reachable/.test(r.error)); assert.strictEqual(f.calls.length, 1);
    },
    'win: guest blocked by policy': async () => {
      const { c } = win(() => fail(1272, 'You cannot access this shared folder because your organization security policies block unauthenticated guest access.'));
      const r = await c.prepare(dir);
      assert.ok(!r.ok && /blocking guest/.test(r.error));
    },
    'win: mapped drive is left alone and reported': async () => {
      const { f, c } = win((cmd, args) => {
        if (args.length === 1) return { ok: true, stdout: 'OK      Y:   \\\\192.168.10.201\\d3 Projects   Microsoft Windows Network\n', stderr: '' };
        if (args.some((a) => a.startsWith('/user:'))) return fail(1219);
      });
      const r = await c.prepare(dir);
      assert.ok(!r.ok && /Drive Y:/.test(r.error), r.error);
      assert.ok(!f.calls.some((x) => x.includes('Y:')));
    },
    'win: same share at once -> one sign-in': async () => {
      const { f, c } = win();
      const [a, b] = await Promise.all([c.prepare(dir), c.prepare(dir + '\\x')]);
      assert.ok(a.ok && b.ok); assert.strictEqual(b.dir, dir + '\\x'); assert.strictEqual(f.calls.length, 1);
    },
    'win: local folders untouched': async () => {
      const { f, c } = win();
      const r = await c.prepare('C:\\exports');
      assert.ok(r.ok && r.dir === 'C:\\exports' && f.calls.length === 0);
    },
    'unreachable host: no sign-in attempted (mac + win)': async () => {
      for (const platform of ['darwin', 'win32']) {
        const f = fake();
        const c = createConnector({ platform, run: f.run, net: 'net', mountRoot: '/m', mkdir: async () => {}, probe: async () => false });
        const r = await c.prepare(dir);
        assert.ok(!r.ok && r.unreachable && r.host === '192.168.10.201', platform);
        assert.strictEqual(f.calls.length, 0, platform);
      }
    },
    'name the app cannot resolve: still let the OS try (NetBIOS)': async () => {
      const f = fake();
      const c = createConnector({ platform: 'darwin', run: f.run, mountRoot: '/m', mkdir: async () => {}, probe: async () => null });
      const r = await c.prepare('\\\\GX3-4488\\d3 Projects');
      assert.ok(r.ok, r.error);
      assert.ok(f.calls.includes('/sbin/mount_smbfs -N //guest:@GX3-4488/d3%20Projects /m/GX3-4488_d3_Projects'), f.calls.join('\n'));
    },
    'mac: reuse a Finder mount made by name (GUEST, any case)': async () => {
      const { f, c } = mac((cmd) => (cmd === '/sbin/mount' ? { ok: true, stdout: '//GUEST:@gx3-4488/d3%20Projects on /Volumes/d3 Projects-1 (smbfs, nodev, nosuid, mounted by me)\n', stderr: '' } : null));
      const r = await c.prepare('\\\\GX3-4488\\d3 Projects');
      assert.ok(r.ok && r.dir === '/Volumes/d3 Projects-1', JSON.stringify(r)); assert.strictEqual(f.calls.length, 1);
    },
    'empty IP in network path is an error, not a pass-through': async () => {
      const { f, c } = mac();
      for (const bad of ['\\\\\\d3 Projects', '\\\\', 'smb:///d3 Projects']) {
        const r = await c.prepare(bad);
        assert.ok(!r.ok && /no machine IP/.test(r.error), bad);
      }
      assert.strictEqual(f.calls.length, 0);
    },
    'mac: reuse existing guest mount': async () => {
      const { f, c } = mac((cmd) => (cmd === '/sbin/mount' ? { ok: true, stdout: '//guest@192.168.10.201/d3%20Projects on /Volumes/d3 Projects (smbfs, nodev, nosuid, mounted by me)\n', stderr: '' } : null));
      const r = await c.prepare(dir + '\\sub');
      assert.ok(r.ok); assert.strictEqual(r.dir, '/Volumes/d3 Projects/sub'); assert.strictEqual(f.calls.length, 1);
    },
    'mac: other user mounted -> eject, mount as guest': async () => {
      const { f, c } = mac((cmd) => (cmd === '/sbin/mount' ? { ok: true, stdout: '//d3@192.168.10.201/d3%20Projects on /Volumes/d3 Projects (smbfs, nodev)\n', stderr: '' } : null));
      const r = await c.prepare(dir);
      assert.ok(r.ok, r.error);
      assert.ok(f.calls.includes('/sbin/umount /Volumes/d3 Projects'));
      assert.ok(f.calls.includes('/sbin/mount_smbfs -N //guest:@192.168.10.201/d3%20Projects /m/192.168.10.201_d3_Projects'));
      assert.strictEqual(r.dir, '/m/192.168.10.201_d3_Projects');
    },
    'mac: guest refused -> host;guest': async () => {
      let n = 0;
      const { f, c } = mac((cmd) => (cmd === '/sbin/mount_smbfs' && n++ === 0 ? { ok: false, code: 77, stdout: '', stderr: 'mount_smbfs: server rejected the connection: Authentication error' } : null));
      const r = await c.prepare(dir);
      assert.ok(r.ok, r.error);
      assert.ok(f.calls.some((x) => x.includes('//192.168.10.201;guest:@192.168.10.201/d3%20Projects')));
    },
  };
  let failed = 0;
  for (const [name, fn] of Object.entries(tests)) {
    try { await fn(); console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '-', e.message); }
  }
  console.log(`connector tests: ${Object.keys(tests).length - failed}/${Object.keys(tests).length} passed`);
}
app.whenReady().then(async () => {
  await connectorTests();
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
  const net = await win.webContents.executeJavaScript(`(async () => {
    document.querySelector('[data-tab="tabNetwork"]').click();
    await new Promise((r) => setTimeout(r, 300));
    const ports = document.querySelectorAll('#netPorts tr').length;
    const machines = document.querySelectorAll('#netMachines tr:not(:has(.issues))').length;
    const ready = document.querySelectorAll('#netMachines .status.ok').length;
    const bad = [...document.querySelectorAll('#netMachines .issues .e')].map((e) => e.textContent);
    const preview = document.getElementById('netPreview').textContent;
    const ifaces = [...document.getElementById('netIface').options].map((o) => o.text);
    document.getElementById('netSendAll').click();
    await new Promise((r) => setTimeout(r, 2500));
    return { ports, machines, ready, bad, previewStart: preview.split('\\n').slice(5, 8), ifaces, log: document.getElementById('netLog').innerText };
  })()`);
  console.log('network tab:', JSON.stringify({ ...net, log: undefined }, null, 1));
  console.log(net.log);
  console.log('script files:', fs.readdirSync('/tmp/deploytest/passion-dir').join(', '));
  const img2 = await win.webContents.capturePage();
  fs.writeFileSync(path.join(out, 'ui-network.png'), img2.toPNG());
  const find = await win.webContents.executeJavaScript(`(async () => {
    document.querySelector('[data-tab="tabWallpapers"]').click();
    const el = document.getElementById('optDeploy');
    el.value = '\\\\\\\\{ip1}\\\\d3 Projects';
    el.dispatchEvent(new Event('input'));
    document.querySelectorAll('#machines .machine')[0].querySelector('input[data-p="ip"]').value = '';
    document.querySelectorAll('#machines .machine')[0].querySelector('input[data-p="ip"]').dispatchEvent(new Event('input'));
    document.querySelectorAll('#machines .machine')[1].querySelector('input[data-p="ip"]').value = '127.0.0.9';
    document.querySelectorAll('#machines .machine')[1].querySelector('input[data-p="ip"]').dispatchEvent(new Event('input'));
    document.getElementById('log').innerHTML = '';
    document.querySelectorAll('#machines .machine')[0].querySelector('[data-a="connect"]').click();
    document.querySelectorAll('#machines .machine')[1].querySelector('[data-a="connect"]').click();
    await new Promise((r) => setTimeout(r, 4500));
    const log = document.getElementById('log').innerText;
    document.querySelectorAll('#machines .machine')[1].querySelector('[data-a="browse"]').click();
    await new Promise((r) => setTimeout(r, 500));
    const dialogOpen = document.getElementById('findDlg').open;
    document.getElementById('findName').value = 'smb://GX3-4488/whatever';
    document.getElementById('findByName').click();
    await new Promise((r) => setTimeout(r, 800));
    const folderBox = document.querySelectorAll('#machines .machine')[1].querySelector('[data-f="deployFolder"]').value;
    return { log: document.getElementById('log').innerText, dialogOpen, closedAfter: !document.getElementById('findDlg').open, folderBox, title: document.getElementById('findTitle').textContent, ifaces: document.getElementById('findIface').options.length };
  })()`);
  console.log('find:', JSON.stringify(find, null, 1));
  const img3 = await win.webContents.capturePage();
  fs.writeFileSync(path.join(out, 'ui-find.png'), img3.toPNG());
  console.log('done', result.files.length);
  app.quit();
});
