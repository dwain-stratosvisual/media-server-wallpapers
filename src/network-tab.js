(function () {
  const api = window.api;
  const N = window.NETSCRIPT;
  const APP = window.APP;
  const $ = (id) => document.getElementById(id);

  let found = [];
  const assign = new Map(); // machine index -> discovered IP
  let selected = 0;
  let scanning = false;
  let interfaces = [];
  let portKeys = '';

  function el(tag, props, ...children) {
    const e = document.createElement(tag);
    Object.entries(props || {}).forEach(([k, v]) => {
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
    });
    children.flat().forEach((c) => c != null && e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c));
    return e;
  }

  const visible = () => !$('tabNetwork').classList.contains('hidden');

  function log(msg, cls) {
    const line = el('div', { class: cls || '', text: msg });
    $('netLog').appendChild(line);
    $('netLog').scrollTop = $('netLog').scrollHeight;
  }

  function baseName(m, i) {
    return APP.fileNameFor(m, i).replace(/\.png$/i, '');
  }

  function prefixToMask(p) {
    const n = p === 0 ? 0 : (0xffffffff << (32 - p)) >>> 0;
    return [24, 16, 8, 0].map((s) => (n >>> s) & 255).join('.');
  }

  // Destination folder for a machine: the discovered machine's share, or the show's d3 Projects folder.
  function targetFor(m, i) {
    const showDir = APP.deployFolderFor(m, i);
    const ip = assign.get(i);
    if (!ip) return showDir;
    const rest = showDir.match(/^\\\\[^\\]+(\\.+)$/);
    return `\\\\${ip}${rest ? rest[1] : '\\d3 Projects'}`;
  }

  function filesFor(m, i) {
    return N.buildFiles(APP.show, m, { number: i + 1, baseName: baseName(m, i) }).map((f) => {
      const body = new TextEncoder().encode(f.text);
      if (!f.bom) return { name: f.name, bytes: body };
      const bytes = new Uint8Array(body.length + 3);
      bytes.set([0xef, 0xbb, 0xbf]);
      bytes.set(body, 3);
      return { name: f.name, bytes };
    });
  }

  // ---------- adapters table ----------
  function renderPorts() {
    const show = APP.show;
    const labels = N.portLabels(show);
    portKeys = labels.join('\n').toLowerCase();
    const body = $('netPorts');
    body.innerHTML = '';
    if (!labels.length) {
      body.appendChild(el('tr', {}, el('td', { colspan: 6, class: 'hint', text: 'Add machines with ports on the Wallpapers tab first.' })));
    }
    labels.forEach((label) => {
      const st = N.portSettings(show, label);
      const update = (field, value) => {
        show.network.ports[label] = Object.assign(N.portSettings(show, label), { [field]: value });
        APP.changed(false, 'net');
      };
      const mask = el('select', { onchange: (e) => update('prefix', Number(e.target.value)) });
      for (let p = 8; p <= 30; p++) mask.add(new Option(`/${p} · ${prefixToMask(p)}`, String(p)));
      mask.value = String(st.prefix);
      body.appendChild(el('tr', {},
        el('td', { text: label }),
        el('td', {}, el('input', { value: st.adapter, placeholder: 'skip', spellcheck: 'false', oninput: (e) => update('adapter', e.target.value) })),
        el('td', { class: 'center' }, el('input', { type: 'checkbox', checked: st.renameToPort, title: `Rename the adapter to "${label}"`, onchange: (e) => update('renameToPort', e.target.checked) })),
        el('td', {}, mask),
        el('td', {}, el('input', { value: st.gateway, placeholder: 'none', spellcheck: 'false', oninput: (e) => update('gateway', e.target.value) })),
        el('td', {}, el('input', { value: st.dns, placeholder: 'none', spellcheck: 'false', oninput: (e) => update('dns', e.target.value) }))
      ));
    });
    $('netRename').checked = show.network.renameComputer !== false;
  }

  // ---------- machines table ----------
  function foundLabel(h) {
    return `${h.name} · ${h.ip}`;
  }

  function renderMachines() {
    const show = APP.show;
    const checks = N.validateShow(show);
    const body = $('netMachines');
    body.innerHTML = '';
    if (selected >= show.machines.length) selected = Math.max(0, show.machines.length - 1);
    show.machines.forEach((m, i) => {
      const chk = checks[i];
      const sel = el('select', {
        onchange: (e) => {
          if (e.target.value) assign.set(i, e.target.value);
          else assign.delete(i);
          refresh();
        },
      });
      sel.add(new Option(`d3 Projects folder · ${APP.deployFolderFor(m, i) || '(none)'}`, ''));
      found.forEach((h) => sel.add(new Option(foundLabel(h), h.ip)));
      const ip = assign.get(i);
      if (ip && !found.some((h) => h.ip === ip)) assign.delete(i);
      sel.value = assign.get(i) || '';
      const state = chk.errors.length ? el('span', { class: 'status err', text: 'needs fixing' }) : el('span', { class: 'status ok', text: 'ready' });
      const row = el('tr', { class: i === selected ? 'selected' : '', onmousedown: () => { if (selected !== i) { selected = i; refresh(); } } },
        el('td', { text: String(i + 1) }),
        el('td', { text: m.role || '' }),
        el('td', { text: m.pcName || '' }),
        el('td', {}, sel),
        el('td', {}, state),
        el('td', {}, el('button', { text: 'Send', onclick: () => sendScripts([i]) }))
      );
      body.appendChild(row);
      if (chk.errors.length || chk.warnings.length) {
        body.appendChild(el('tr', { class: i === selected ? 'selected' : '' },
          el('td', {}),
          el('td', { colspan: 5, class: 'issues' },
            ...chk.errors.map((t) => el('div', { class: 'e', text: '✗ ' + t })),
            ...chk.warnings.map((t) => el('div', { class: 'w', text: '⚠ ' + t })))));
      }
    });
    if (!show.machines.length) body.appendChild(el('tr', {}, el('td', { colspan: 6, class: 'hint', text: 'No machines yet.' })));
  }

  function renderPreview() {
    const show = APP.show;
    const m = show.machines[selected];
    if (!m) { $('netPreview').textContent = ''; $('netPreviewTitle').textContent = 'Script preview'; return; }
    $('netPreviewTitle').textContent = `Script preview · ${selected + 1}. ${m.role || ''} · ${baseName(m, selected)}_Configure-Network.ps1`;
    $('netPreview').textContent = N.buildPs1(show, m, { number: selected + 1 });
  }

  // ---------- discovery ----------
  function renderFound() {
    const show = APP.show;
    const body = $('netFound');
    body.innerHTML = '';
    if (!found.length) {
      body.appendChild(el('tr', {}, el('td', { colspan: 4, class: 'hint', text: scanning ? 'Searching…' : 'No machines found yet.' })));
      return;
    }
    const names = new Set(show.machines.map((m) => String(m.pcName || '').toLowerCase()));
    found.forEach((h) => {
      const sel = el('select', {
        onchange: (e) => {
          [...assign.entries()].forEach(([k, v]) => { if (v === h.ip) assign.delete(k); });
          if (e.target.value !== '') assign.set(Number(e.target.value), h.ip);
          refresh();
        },
      });
      sel.add(new Option('—', ''));
      show.machines.forEach((m, i) => sel.add(new Option(`${i + 1}. ${m.role || ''} (${m.pcName || ''})`, String(i))));
      const owner = [...assign.entries()].find(([, v]) => v === h.ip);
      sel.value = owner ? String(owner[0]) : '';
      body.appendChild(el('tr', { class: names.has(h.name.toLowerCase()) ? 'known' : '', title: names.has(h.name.toLowerCase()) ? 'Already has a PC name from this show' : '' },
        el('td', { text: h.name }),
        el('td', { text: h.ip }),
        el('td', { text: h.mac || '' }),
        el('td', {}, sel)));
    });
  }

  async function loadInterfaces() {
    interfaces = await api.listInterfaces();
    const sel = $('netIface');
    const prev = sel.value;
    sel.innerHTML = '';
    interfaces.forEach((f, k) => sel.add(new Option(`${f.name} · ${f.address}/${f.prefix}`, String(k))));
    if (!interfaces.length) sel.add(new Option('No network adapters found', ''));
    if (prev && sel.querySelector(`option[value="${prev}"]`)) sel.value = prev;
    describeScan();
  }

  function describeScan() {
    const f = interfaces[Number($('netIface').value)];
    if (!f || scanning) return;
    const prefix = Math.max(16, f.prefix);
    const count = Math.max(1, 2 ** (32 - prefix) - 2);
    const secs = Math.ceil(count / 2000) + 3;
    const linkLocal = f.address.startsWith('169.254.') ? ' This adapter has a self-assigned address, the same kind a freshly reimaged server gets.' : '';
    const capped = f.prefix < 16 ? ' Only the /16 around this address is searched.' : '';
    $('netScanInfo').textContent = `Searches ${count.toLocaleString()} addresses (about ${secs} s).${capped}${linkLocal}`;
  }

  async function scan() {
    if (scanning) { api.cancelScan(); return; }
    const f = interfaces[Number($('netIface').value)];
    if (!f) return;
    scanning = true;
    found = [];
    $('netScan').textContent = 'Stop';
    renderFound();
    log(`Scanning from ${f.name} (${f.address}/${f.prefix})…`);
    const res = await api.scanNetwork(f.address, f.prefix);
    scanning = false;
    $('netScan').textContent = 'Scan';
    if (!res.ok) {
      log(`✗ Scan failed: ${res.error}`, 'err');
      $('netScanInfo').textContent = `Scan failed: ${res.error}`;
    } else {
      found = res.hosts.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      const show = APP.show;
      found.forEach((h) => {
        const i = show.machines.findIndex((m) => String(m.pcName || '').toLowerCase() === h.name.toLowerCase());
        if (i >= 0 && !assign.has(i) && ![...assign.values()].includes(h.ip)) assign.set(i, h.ip);
      });
      const msg = `${res.cancelled ? 'Stopped' : 'Done'}: found ${found.length} machine${found.length === 1 ? '' : 's'}.`;
      log(msg, found.length ? 'ok' : '');
      found.forEach((h) => log(`  ${h.name}  ${h.ip}  ${h.mac}`));
      $('netScanInfo').textContent = found.length
        ? `${msg} Use "Assign to" to match each one to a machine in the show.`
        : `${msg} Check the cable and that this adapter is on the same network as the servers.`;
    }
    refresh();
  }

  api.onScanFound((h) => {
    if (!scanning || found.some((x) => x.ip === h.ip)) return;
    found.push(h);
    renderFound();
  });
  api.onScanProgress((p) => {
    if (scanning) $('netScanInfo').textContent = `Searching… ${p.sent.toLocaleString()} of ${p.total.toLocaleString()} addresses, ${p.found} found`;
  });

  // ---------- export / send ----------
  function ready(indexes) {
    const checks = N.validateShow(APP.show);
    return indexes.filter((i) => {
      if (!checks[i].errors.length) return true;
      log(`✗ ${i + 1}. ${APP.show.machines[i].role}: skipped, ${checks[i].errors[0]}`, 'err');
      return false;
    });
  }

  async function exportAll() {
    const show = APP.show;
    const list = ready(show.machines.map((_, i) => i));
    if (!list.length) return;
    const dir = await api.chooseFolder('Export network scripts to… (a USB drive works)');
    if (!dir) return;
    let ok = 0;
    for (const i of list) {
      let good = true;
      for (const f of filesFor(show.machines[i], i)) {
        const res = await api.writeFile(dir, f.name, f.bytes);
        if (!res.ok) { good = false; log(`✗ ${f.name}: ${res.error}`, 'err'); }
      }
      if (good) { ok++; log(`✓ ${i + 1}. ${show.machines[i].role}: ${baseName(show.machines[i], i)}_Configure-Network.bat`, 'ok'); }
    }
    log(`Exported scripts for ${ok} of ${list.length} machines to ${dir}`);
    api.revealFolder(dir);
  }

  async function sendScripts(indexes) {
    const show = APP.show;
    const list = ready(indexes);
    if (!list.length) return;
    log(`Sending scripts to ${list.length} machine${list.length > 1 ? 's' : ''}…`);
    let ok = 0;
    await Promise.all(list.map(async (i) => {
      const m = show.machines[i];
      const dir = targetFor(m, i);
      let good = true;
      for (const f of filesFor(m, i)) {
        const res = await api.writeFile(dir, f.name, f.bytes);
        (res.steps || []).forEach((s) => log(`  ${s}`));
        if (!res.ok) {
          good = false;
          log(`✗ ${i + 1}. ${m.role} → ${dir} · ${res.error}`, 'err');
          if (res.unreachable) log(`  ⚠ Nothing answered at ${res.host}. If it still has an old show's IPs, set its A port to DHCP, then use Find machines → Assign to.`, 'warn');
          break;
        }
      }
      if (good) { ok++; log(`✓ ${i + 1}. ${m.role} → ${dir}`, 'ok'); }
    }));
    log(`Sent scripts to ${ok} of ${list.length}.`);
  }

  // ---------- wiring ----------
  let lastShow = null;
  function refresh() {
    if (APP.show !== lastShow) { lastShow = APP.show; assign.clear(); found = []; }
    renderMachines();
    renderFound();
    renderPreview();
  }

  function renderAll() {
    renderPorts();
    refresh();
  }

  APP.onChange((structural, source) => {
    if (!visible() || !APP.show) return;
    const keys = N.portLabels(APP.show).join('\n').toLowerCase();
    if (source !== 'net' || keys !== portKeys) renderPorts();
    refresh();
  });

  $('netRename').addEventListener('change', (e) => { APP.show.network.renameComputer = e.target.checked; APP.changed(false, 'net'); });
  $('netIface').addEventListener('change', describeScan);
  $('netIfaceRefresh').addEventListener('click', loadInterfaces);
  $('netScan').addEventListener('click', scan);
  $('netExport').addEventListener('click', exportAll);
  $('netSendAll').addEventListener('click', () => {
    const n = APP.show.machines.length;
    if (n && confirm(`Copy network scripts for ${n} machine(s) to their selected folders?`)) sendScripts(APP.show.machines.map((_, i) => i));
  });

  loadInterfaces();
})();
