(function () {
  const api = window.api;
  const $ = (id) => document.getElementById(id);

  const DEFAULT_DEPLOY = '\\\\{ip1}\\d3 Projects';
  const PRESETS = [
    [1920, 1080, 'HD'],
    [1920, 1200, 'WUXGA'],
    [2560, 1440, 'QHD'],
    [2560, 1600, 'WQXGA'],
    [3440, 1440, 'Ultrawide'],
    [3840, 1600, 'Ultrawide'],
    [3840, 2160, '4K UHD'],
    [3840, 2400, 'WQUXGA'],
    [4096, 2160, 'DCI 4K'],
    [5120, 1440, 'Super ultrawide'],
    [5120, 2880, '5K'],
  ];
  const IP_RE = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

  let show;
  let selected = 0;
  let view = 'full';
  const status = new Map();

  // ---------- helpers ----------
  function normalize(s) {
    s.display = Object.assign({ width: 1920, height: 1080, scaling: 'auto' }, s.display);
    s.options = Object.assign(
      { showModel: true, showSpeed: true, fileName: '{nn}_{role}_{pcname}', deployFolder: DEFAULT_DEPLOY },
      s.options
    );
    if (!s.options.deployFolder) s.options.deployFolder = DEFAULT_DEPLOY;
    s.machines = (s.machines || []).map((m) => Object.assign({ role: '', pcName: '', model: '', ports: [] }, m));
    s.network = Object.assign({ ports: {}, renameComputer: true }, s.network);
    return s;
  }

  function fill(tpl, m, i) {
    const vars = {
      nn: String(i + 1).padStart(2, '0'),
      n: String(i + 1),
      role: m.role || '',
      pcname: m.pcName || '',
      model: m.model || '',
      show: show.name || '',
    };
    (m.ports || []).forEach((p, k) => (vars[`ip${k + 1}`] = p.ip || ''));
    return String(tpl || '').replace(/\{(\w+)\}/g, (all, k) => (k.toLowerCase() in vars ? vars[k.toLowerCase()] : ''));
  }

  function fileNameFor(m, i) {
    const raw = fill(show.options.fileName || '{nn}_{role}_{pcname}', m, i);
    const clean = raw.replace(/\s+/g, '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/^\.+/, '');
    return (clean || `machine_${i + 1}`) + '.png';
  }

  function deployFolderFor(m, i) {
    return fill(m.deployFolder || show.options.deployFolder || DEFAULT_DEPLOY, m, i).trim();
  }

  function bumpIp(ip, by) {
    const parts = String(ip || '').split('.');
    if (parts.length !== 4 || !parts.every((p) => /^\d+$/.test(p))) return ip;
    parts[3] = String(Math.min(255, Math.max(0, Number(parts[3]) + by)));
    return parts.join('.');
  }

  function bumpTrailingNumber(text) {
    return String(text || '').replace(/(\d+)$/, (d) => String(Number(d) + 1).padStart(d.length, '0'));
  }

  const measureCanvas = document.createElement('canvas');
  function metrics() {
    return WP.measureShow(measureCanvas.getContext('2d'), show);
  }

  function renderToBytes(m, met) {
    const c = document.createElement('canvas');
    WP.drawWallpaper(c, show, m, met);
    return new Promise((resolve) =>
      c.toBlob(async (blob) => resolve(new Uint8Array(await blob.arrayBuffer())), 'image/png')
    );
  }

  function log(msg, cls) {
    const line = document.createElement('div');
    if (cls) line.className = cls;
    line.textContent = msg;
    $('log').appendChild(line);
    $('log').scrollTop = $('log').scrollHeight;
  }

  let saveTimer;
  const listeners = [];
  function changed(structural, source) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => api.writeAutosave(show), 400);
    if (structural) renderMachines();
    schedulePreview();
    updateDeployExample();
    listeners.forEach((fn) => fn(!!structural, source));
  }

  // ---------- show-level controls ----------
  function fillResolutionSelect(sel, withDefault) {
    sel.innerHTML = '';
    if (withDefault) sel.add(new Option('Show default', 'default'));
    PRESETS.forEach(([w, h, n]) => sel.add(new Option(`${w} × ${h}  (${n})`, `${w}x${h}`)));
    sel.add(new Option('Custom', 'custom'));
  }

  function fillScalingSelect(sel, withDefault) {
    sel.innerHTML = '';
    if (withDefault) sel.add(new Option('Show default', 'default'));
    sel.add(new Option('Auto (from height)', 'auto'));
    WP.SCALING_OPTIONS.forEach((p) => sel.add(new Option(`${p}%`, String(p))));
  }

  function presetValue(w, h) {
    return PRESETS.some(([pw, ph]) => pw === Number(w) && ph === Number(h)) ? `${w}x${h}` : 'custom';
  }

  function loadShowControls() {
    $('showName').value = show.name || '';
    $('resW').value = show.display.width;
    $('resH').value = show.display.height;
    $('resPreset').value = presetValue(show.display.width, show.display.height);
    $('scaling').value = String(show.display.scaling || 'auto');
    $('optModel').checked = !!show.options.showModel;
    $('optSpeed').checked = !!show.options.showSpeed;
    $('optFile').value = show.options.fileName;
    $('optDeploy').value = show.options.deployFolder;
    updateDeployExample();
  }

  function updateDeployExample() {
    const m = show.machines[0];
    $('deployExample').textContent = m ? fill(show.options.deployFolder, m, 0) : '';
  }

  function bindShowControls() {
    fillResolutionSelect($('resPreset'), false);
    fillScalingSelect($('scaling'), false);
    $('showName').addEventListener('input', (e) => { show.name = e.target.value; changed(); });
    $('resPreset').addEventListener('change', (e) => {
      if (e.target.value !== 'custom') {
        const [w, h] = e.target.value.split('x').map(Number);
        show.display.width = w;
        show.display.height = h;
        $('resW').value = w;
        $('resH').value = h;
      }
      changed();
    });
    const onSize = () => {
      show.display.width = Number($('resW').value) || 1920;
      show.display.height = Number($('resH').value) || 1080;
      $('resPreset').value = presetValue(show.display.width, show.display.height);
      changed();
    };
    $('resW').addEventListener('input', onSize);
    $('resH').addEventListener('input', onSize);
    $('scaling').addEventListener('change', (e) => { show.display.scaling = e.target.value; changed(); });
    $('optModel').addEventListener('change', (e) => { show.options.showModel = e.target.checked; changed(); });
    $('optSpeed').addEventListener('change', (e) => { show.options.showSpeed = e.target.checked; changed(); });
    $('optFile').addEventListener('input', (e) => { show.options.fileName = e.target.value; changed(); });
    $('optDeploy').addEventListener('input', (e) => { show.options.deployFolder = e.target.value; changed(); });
  }

  // ---------- machines ----------
  function setStatus(i, cls, text) {
    status.set(i, { cls, text });
    const el = document.querySelectorAll('#machines .machine')[i];
    if (el) {
      const s = el.querySelector('.status');
      s.className = 'status ' + (cls || '');
      s.textContent = text || '';
    }
  }

  function renderMachines() {
    const host = $('machines');
    host.innerHTML = '';
    const tpl = $('machineTpl');
    show.machines.forEach((m, i) => {
      const el = tpl.content.firstElementChild.cloneNode(true);
      el.classList.toggle('selected', i === selected);
      el.querySelector('.m-num').textContent = i + 1;
      const st = status.get(i);
      if (st) {
        el.querySelector('.status').className = 'status ' + st.cls;
        el.querySelector('.status').textContent = st.text;
      }

      const f = (name) => el.querySelector(`[data-f="${name}"]`);
      ['role', 'pcName', 'model', 'deployFolder'].forEach((k) => {
        f(k).value = m[k] || '';
        f(k).addEventListener('input', (e) => { m[k] = e.target.value; changed(); });
      });

      const res = f('res');
      fillResolutionSelect(res, true);
      const hasOwnRes = m.width && m.height;
      res.value = hasOwnRes ? presetValue(m.width, m.height) : 'default';
      const toggleCustom = () =>
        el.querySelectorAll('.m-custom').forEach((c) => c.classList.toggle('hidden', res.value !== 'custom'));
      f('width').value = m.width || show.display.width;
      f('height').value = m.height || show.display.height;
      toggleCustom();
      res.addEventListener('change', () => {
        if (res.value === 'default') { delete m.width; delete m.height; }
        else if (res.value === 'custom') { m.width = Number(f('width').value); m.height = Number(f('height').value); }
        else { [m.width, m.height] = res.value.split('x').map(Number); }
        toggleCustom();
        changed();
      });
      ['width', 'height'].forEach((k) =>
        f(k).addEventListener('input', (e) => { m[k] = Number(e.target.value) || undefined; changed(); })
      );

      const sc = f('scaling');
      fillScalingSelect(sc, true);
      sc.value = m.scaling ? String(m.scaling) : 'default';
      sc.addEventListener('change', () => {
        if (sc.value === 'default') delete m.scaling;
        else m.scaling = sc.value;
        changed();
      });

      const tbody = el.querySelector('tbody');
      (m.ports || []).forEach((p, k) => {
        const tr = document.createElement('tr');
        tr.innerHTML =
          '<td><input data-p="port" spellcheck="false"></td><td><input data-p="speed" spellcheck="false"></td>' +
          '<td><input data-p="ip" spellcheck="false"></td>' +
          '<td><button data-pa="fill" title="Fill this IP down to the machines below, adding 1 each time">↓</button> ' +
          '<button data-pa="up" title="Move up">▲</button> <button data-pa="del" title="Remove">✕</button></td>';
        tr.querySelectorAll('[data-p]').forEach((inp) => {
          const key = inp.dataset.p;
          inp.value = p[key] || '';
          const validate = () => {
            if (key === 'ip') inp.style.borderColor = !inp.value || IP_RE.test(inp.value.trim()) ? '' : '#c0504d';
          };
          validate();
          inp.addEventListener('input', () => { p[key] = inp.value; validate(); changed(); });
        });
        tr.querySelector('[data-pa="fill"]').addEventListener('click', () => {
          for (let j = i + 1; j < show.machines.length; j++) {
            const other = show.machines[j];
            other.ports = other.ports || [];
            if (!other.ports[k]) other.ports[k] = { port: p.port, speed: p.speed, ip: '' };
            other.ports[k].ip = bumpIp(p.ip, j - i);
          }
          changed(true);
        });
        tr.querySelector('[data-pa="up"]').addEventListener('click', () => {
          if (k > 0) { [m.ports[k - 1], m.ports[k]] = [m.ports[k], m.ports[k - 1]]; changed(true); }
        });
        tr.querySelector('[data-pa="del"]').addEventListener('click', () => { m.ports.splice(k, 1); changed(true); });
        tbody.appendChild(tr);
      });

      const act = (name, fn) => el.querySelector(`[data-a="${name}"]`).addEventListener('click', (e) => { e.stopPropagation(); fn(); });
      act('addPort', () => {
        m.ports = m.ports || [];
        m.ports.push({ port: '', speed: '', ip: '' });
        changed(true);
      });
      act('up', () => { if (i > 0) { move(i, i - 1); } });
      act('down', () => { if (i < show.machines.length - 1) { move(i, i + 1); } });
      act('dup', () => {
        const copy = JSON.parse(JSON.stringify(m));
        copy.role = bumpTrailingNumber(copy.role);
        copy.pcName = bumpTrailingNumber(copy.pcName);
        (copy.ports || []).forEach((p) => (p.ip = bumpIp(p.ip, 1)));
        delete copy.deployFolder;
        show.machines.splice(i + 1, 0, copy);
        selected = i + 1;
        status.clear();
        changed(true);
      });
      act('del', () => {
        if (!confirm(`Delete machine ${i + 1} (${m.role || 'unnamed'})?`)) return;
        show.machines.splice(i, 1);
        selected = Math.min(selected, show.machines.length - 1);
        status.clear();
        changed(true);
      });
      act('browse', () => openFind(i));
      act('connect', () => connectMachine(i));
      act('send', () => sendMachines([i]));

      el.addEventListener('mousedown', () => {
        if (selected !== i) {
          selected = i;
          document.querySelectorAll('#machines .machine').forEach((x, j) => x.classList.toggle('selected', j === i));
          schedulePreview();
        }
      });
      host.appendChild(el);
    });
  }

  function move(from, to) {
    const [m] = show.machines.splice(from, 1);
    show.machines.splice(to, 0, m);
    selected = to;
    status.clear();
    changed(true);
  }

  // ---------- preview ----------
  let previewQueued = false;
  function schedulePreview() {
    if (previewQueued) return;
    previewQueued = true;
    requestAnimationFrame(() => { previewQueued = false; drawPreview(); });
  }

  function drawPreview() {
    const canvas = $('preview');
    const wrap = $('previewWrap');
    const m = show.machines[selected];
    if (!m) {
      canvas.width = 16; canvas.height = 9;
      $('previewTitle').textContent = 'Preview';
      $('previewInfo').textContent = 'Add a machine to begin.';
      return;
    }
    const r = WP.drawWallpaper(canvas, show, m, metrics());
    const d = r.display;
    wrap.className = 'preview-wrap ' + view;
    if (view === 'corner') {
      canvas.style.width = d.width / devicePixelRatio + 'px';
      canvas.style.height = d.height / devicePixelRatio + 'px';
    } else {
      canvas.style.width = '';
      canvas.style.height = '';
    }
    $('previewTitle').textContent = `Preview · ${selected + 1}. ${m.role || ''}`;
    const pct = Math.round((r.blockW / d.width) * 100);
    const warn = pct > 40 ? `  ⚠ label covers ${pct}% of the width` : '';
    $('previewInfo').textContent =
      `${d.width} × ${d.height} · ${d.scaling}% scaling · label ${Math.round(r.blockW)} px wide${warn}\n` +
      `File: ${fileNameFor(m, selected)}   Folder: ${deployFolderFor(m, selected) || '(none)'}`;
    $('previewInfo').style.whiteSpace = 'pre-wrap';
  }

  // ---------- export / deploy ----------
  async function exportMachines(indexes) {
    if (!indexes.length) return;
    const dir = await api.chooseFolder('Export wallpapers to…');
    if (!dir) return;
    const met = metrics();
    let ok = 0;
    for (const i of indexes) {
      const m = show.machines[i];
      const res = await api.writeFile(dir, fileNameFor(m, i), await renderToBytes(m, met));
      if (res.ok) { ok++; log(`✓ ${res.path}`, 'ok'); }
      else log(`✗ ${fileNameFor(m, i)}: ${res.error}`, 'err');
    }
    log(`Exported ${ok} of ${indexes.length} to ${dir}`);
    api.revealFolder(dir);
  }

  function logSteps(res) {
    (res.steps || []).forEach((st) => log(`  ${st}`));
  }

  function warnUnreachable(res, i) {
    if (!res.unreachable) return;
    log(`  ⚠ Nothing answered at ${res.host}. If this server came from another show it still has that show's IPs. ` +
      `Set its A port to DHCP (and your laptop's adapter), then click … next to Connect on machine ${i + 1} to find it.`, 'warn');
  }

  // ---------- find a machine on the network ----------
  let findIndex = -1;
  let findScanning = false;
  let findHosts = [];
  let findIfaces = [];

  async function loadFindIfaces() {
    findIfaces = await api.listInterfaces();
    const sel = $('findIface');
    sel.innerHTML = '';
    findIfaces.forEach((f, k) => sel.add(new Option(`${f.name} · ${f.address}/${f.prefix}`, String(k))));
    if (!findIfaces.length) sel.add(new Option('No network adapters found', ''));
    const auto = findIfaces.findIndex((f) => f.address.startsWith('169.254.'));
    if (auto >= 0) sel.value = String(auto);
  }

  function renderFind() {
    const m = show.machines[findIndex];
    const body = $('findList');
    body.innerHTML = '';
    if (!findHosts.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 4;
      td.className = 'hint';
      td.textContent = findScanning ? 'Searching…' : 'No machines found yet.';
      tr.appendChild(td);
      body.appendChild(tr);
      return;
    }
    findHosts.forEach((h) => {
      const tr = document.createElement('tr');
      if (m && h.name.toLowerCase() === String(m.pcName || '').toLowerCase()) tr.className = 'match';
      [h.name, h.ip, h.mac || ''].forEach((t) => { const td = document.createElement('td'); td.textContent = t; tr.appendChild(td); });
      const td = document.createElement('td');
      const b = document.createElement('button');
      b.textContent = 'Use';
      b.addEventListener('click', () => useFound(h));
      td.appendChild(b);
      tr.appendChild(td);
      body.appendChild(tr);
    });
  }

  async function connectMachine(i) {
    const m = show.machines[i];
    const dir = deployFolderFor(m, i);
    setStatus(i, 'busy', 'connecting…');
    const res = await api.connectFolder(dir);
    logSteps(res);
    setStatus(i, res.ok ? 'ok' : 'err', res.ok ? 'connected' : 'failed');
    log(`${res.ok ? '✓' : '✗'} ${i + 1}. ${m.role}: ${dir}${res.ok ? '' : ' · ' + res.error}`, res.ok ? 'ok' : 'err');
    warnUnreachable(res, i);
    return res;
  }

  // Points the machine at \\<host>\<share> and connects straight away.
  async function useHost(host, label) {
    const i = findIndex;
    const m = show.machines[i];
    if (!m || !host) return;
    const base = fill(show.options.deployFolder || DEFAULT_DEPLOY, m, i);
    const rest = base.match(/^\\\\[^\\]*(\\.+)$/);
    m.deployFolder = `\\\\${host}${rest ? rest[1] : '\\d3 Projects'}`;
    log(`${i + 1}. ${m.role} now uses ${m.deployFolder}${label ? ` (${label})` : ''}. Clear its folder box to go back to the show default.`);
    status.delete(i);
    $('findDlg').close();
    changed(true);
    await connectMachine(i);
  }

  function useFound(h) {
    useHost(h.ip, h.name);
  }

  async function openFind(i) {
    findIndex = i;
    const m = show.machines[i];
    $('findTitle').textContent = `Find ${i + 1}. ${m.role || 'machine'} on the network`;
    if (!findScanning) $('findInfo').textContent = 'Pick the adapter connected to the servers, then Scan.';
    renderFind();
    $('findDlg').showModal();
    await loadFindIfaces();
  }

  async function findScan() {
    if (findScanning) { api.cancelScan(); return; }
    const f = findIfaces[Number($('findIface').value)];
    if (!f) return;
    findScanning = true;
    findHosts = [];
    $('findScan').textContent = 'Stop';
    renderFind();
    const res = await api.scanNetwork(f.address, f.prefix);
    findScanning = false;
    $('findScan').textContent = 'Scan';
    if (!res.ok) {
      $('findInfo').textContent = `Scan failed: ${res.error}`;
    } else {
      findHosts = res.hosts.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      $('findInfo').textContent = findHosts.length
        ? `Found ${findHosts.length}. Click Use on the right one (a fresh or old-show server shows its current name).`
        : 'Nothing found. Check the server is set to DHCP, your laptop adapter too, and both are on the same switch.';
    }
    renderFind();
  }

  api.onScanFound((h) => {
    if (!findScanning || findHosts.some((x) => x.ip === h.ip)) return;
    findHosts.push(h);
    renderFind();
  });
  api.onScanProgress((p) => {
    if (findScanning) $('findInfo').textContent = `Searching… ${p.sent.toLocaleString()} of ${p.total.toLocaleString()} addresses, ${p.found} found`;
  });

  async function checkFolders() {
    log('Checking d3 Projects folders…');
    await Promise.all(
      show.machines.map(async (m, i) => {
        const dir = deployFolderFor(m, i);
        setStatus(i, 'busy', 'checking…');
        const res = await api.checkFolder(dir);
        logSteps(res);
        setStatus(i, res.ok ? 'ok' : 'err', res.ok ? 'folder found' : 'not found');
        log(`${res.ok ? '✓' : '✗'} ${i + 1}. ${m.role}: ${dir}${res.ok ? '' : ' · ' + res.error}`, res.ok ? 'ok' : 'err');
        warnUnreachable(res, i);
      })
    );
  }

  async function sendMachines(indexes) {
    const met = metrics();
    log(`Sending ${indexes.length} wallpaper${indexes.length > 1 ? 's' : ''}…`);
    let ok = 0;
    await Promise.all(
      indexes.map(async (i) => {
        const m = show.machines[i];
        const dir = deployFolderFor(m, i);
        const name = fileNameFor(m, i);
        setStatus(i, 'busy', 'sending…');
        const res = await api.writeFile(dir, name, await renderToBytes(m, met));
        logSteps(res);
        if (res.ok) { ok++; setStatus(i, 'ok', 'sent'); log(`✓ ${i + 1}. ${m.role} → ${res.path}`, 'ok'); }
        else { setStatus(i, 'err', 'failed'); log(`✗ ${i + 1}. ${m.role} → ${dir} · ${res.error}`, 'err'); warnUnreachable(res, i); }
      })
    );
    log(`Sent ${ok} of ${indexes.length}.`);
  }

  // ---------- file actions ----------
  function setShow(s) {
    show = normalize(s);
    selected = 0;
    status.clear();
    loadShowControls();
    changed(true);
  }

  function bindActions() {
    $('btnNew').addEventListener('click', () => {
      if (confirm('Start a new show? Unsaved changes to the current show will be lost.')) setShow(EXAMPLES.newShow());
    });
    $('btnExample').addEventListener('click', () => {
      if (confirm('Load the Passion Conference example? This replaces the current show.')) setShow(EXAMPLES.passionShow());
    });
    $('btnOpen').addEventListener('click', async () => {
      try {
        const res = await api.openShow();
        if (res) { setShow(res.data); log(`Opened ${res.path}`); }
      } catch (err) {
        log(`✗ Could not open show: ${err.message}`, 'err');
      }
    });
    $('btnSave').addEventListener('click', async () => {
      const name = (show.name || 'show').replace(/[<>:"/\\|?*]/g, '') + '.wallpapers.json';
      const p = await api.saveShow(show, name);
      if (p) log(`Saved ${p}`, 'ok');
    });
    $('btnAddMachine').addEventListener('click', () => {
      const last = show.machines[show.machines.length - 1];
      const m = last
        ? {
            role: '', pcName: '', model: last.model,
            ports: (last.ports || []).map((p) => ({ port: p.port, speed: p.speed, ip: bumpIp(p.ip, 1) })),
          }
        : { role: '', pcName: '', model: '', ports: [] };
      show.machines.push(m);
      selected = show.machines.length - 1;
      changed(true);
    });
    $('viewFull').addEventListener('click', () => { view = 'full'; $('viewFull').classList.add('on'); $('viewCorner').classList.remove('on'); schedulePreview(); });
    $('viewCorner').addEventListener('click', () => { view = 'corner'; $('viewCorner').classList.add('on'); $('viewFull').classList.remove('on'); schedulePreview(); });
    $('btnExportAll').addEventListener('click', () => exportMachines(show.machines.map((_, i) => i)));
    $('btnExportOne').addEventListener('click', () => show.machines[selected] && exportMachines([selected]));
    $('btnCheck').addEventListener('click', checkFolders);
    $('findClose').addEventListener('click', () => { if (findScanning) api.cancelScan(); $('findDlg').close(); });
    $('findIfaceRefresh').addEventListener('click', loadFindIfaces);
    const byName = () => {
      const name = $('findName').value.trim().replace(/^(smb:)?[\\/]+/i, '').split(/[\\/]/)[0];
      if (!name) { $('findName').focus(); return; }
      if (findScanning) api.cancelScan();
      useHost(name);
    };
    $('findByName').addEventListener('click', byName);
    $('findName').addEventListener('keydown', (e) => { if (e.key === 'Enter') byName(); });
    $('findScan').addEventListener('click', findScan);
    $('findFolder').addEventListener('click', async () => {
      const m = show.machines[findIndex];
      if (!m) return;
      const dir = await api.chooseFolder(`d3 Projects folder for ${m.role || 'machine ' + (findIndex + 1)}`);
      if (dir) { m.deployFolder = dir; status.delete(findIndex); $('findDlg').close(); changed(true); }
    });
    document.querySelectorAll('.tabs [data-tab]').forEach((b) => b.addEventListener('click', () => {
      document.querySelectorAll('.tabs [data-tab]').forEach((x) => x.classList.toggle('on', x === b));
      document.querySelectorAll('main.tab').forEach((t) => t.classList.toggle('hidden', t.id !== b.dataset.tab));
      listeners.forEach((fn) => fn(true, 'tab'));
    }));
    document.querySelectorAll('[data-copylog]').forEach((b) => b.addEventListener('click', async () => {
      await navigator.clipboard.writeText($(b.dataset.copylog).innerText);
      const t = b.textContent;
      b.textContent = 'Copied';
      setTimeout(() => (b.textContent = t), 1200);
    }));
    $('btnSendAll').addEventListener('click', () => {
      if (!show.machines.length) return;
      if (confirm(`Copy ${show.machines.length} wallpaper(s) into each machine's d3 Projects folder?`)) {
        sendMachines(show.machines.map((_, i) => i));
      }
    });
  }

  async function init() {
    await Promise.all([document.fonts.load('16px "WP Sans"'), document.fonts.load('16px "WP Sans Bold"')]);
    bindShowControls();
    bindActions();
    const saved = await api.readAutosave();
    setShow(saved && saved.machines ? saved : EXAMPLES.newShow());
    log('Ready. Your work is saved automatically. Use Save… to keep a copy of the show file.');
  }

  window.APP = {
    get show() { return show; },
    changed,
    onChange: (fn) => listeners.push(fn),
    fill,
    fileNameFor,
    deployFolderFor,
  };

  init();
})();
