// Signs in to machine shares as "guest" with no password before files are written.
// Windows: `net use` (session only). Mac: `mount_smbfs` into the app's own mount folder.
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');

const GUEST = 'guest';
// net use errors where retrying with other credentials cannot help.
const UNREACHABLE = new Set([53, 64, 121, 1222, 1231, 1232]);
const SHARE_MISSING = 67;
const GUEST_BLOCKED = 1272;

// Accepts \\host\share\sub, //host/share/sub or smb://host/share/sub.
function parseShare(dir) {
  const s = String(dir || '').trim();
  const m = s.match(/^(?:smb:)?(?:\\\\|\/\/)([^\\/]+)[\\/]+([^\\/]+)(?:[\\/]+(.*))?$/i);
  if (!m) return null;
  const dec = (v) => { try { return decodeURIComponent(v); } catch { return v; } };
  const host = dec(m[1]);
  const share = dec(m[2]);
  const sub = (m[3] || '').split(/[\\/]+/).filter(Boolean).map(dec);
  return { host, share, sub, unc: `\\\\${host}\\${share}` };
}

function defaultRun(cmd, args, timeout) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout, stderr) => {
      resolve({ ok: !err, code: err ? err.code : 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

function netError(r) {
  const text = `${r.stderr}\n${r.stdout}`;
  const m = text.match(/\b(\d{2,10})\b/);
  const code = m ? Number(m[1]) : null;
  const msg = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join(' ').slice(0, 200);
  return { code, msg: msg || `net use failed (${r.code})`, guestBlocked: code === GUEST_BLOCKED || /guest access/i.test(text) };
}

// Parses `net use` listing into { local, remote } entries.
function parseNetUse(text) {
  return String(text).split(/\r?\n/).map((line) => {
    const rm = line.match(/(\\\\[^\\\s]+\\.*?)(?:\s{2,}|$)/);
    if (!rm) return null;
    const lm = line.match(/(?:^|\s)([A-Z]:)\s+\\\\/i);
    return { local: lm ? lm[1].toUpperCase() : '', remote: rm[1].trim() };
  }).filter(Boolean);
}

// Parses macOS `mount` output into smbfs entries.
function parseMounts(text) {
  return String(text).split(/\r?\n/).map((line) => {
    const m = line.match(/^\/\/(?:([^@]+)@)?([^/]+)\/(\S+) on (.+) \(smbfs/);
    if (!m) return null;
    const dec = (v) => { try { return decodeURIComponent(v); } catch { return v; } };
    const user = m[1] ? dec(m[1]).split(';').pop().split(':')[0] : '';
    return { user, host: dec(m[2]), share: dec(m[3]), mountpoint: m[4] };
  }).filter(Boolean);
}

function createConnector(opts = {}) {
  const platform = opts.platform || process.platform;
  const run = opts.run || defaultRun;
  const mountRoot = opts.mountRoot;
  const mkdir = opts.mkdir || ((d) => fs.promises.mkdir(d, { recursive: true }));
  const net = opts.net || (process.env.SystemRoot ? path.join(process.env.SystemRoot, 'System32', 'net.exe') : 'net');
  const created = new Map();
  const inflight = new Map();
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

  async function windows(p, steps) {
    const tryUser = async (user) => {
      const r = await run(net, ['use', p.unc, '', `/user:${user}`, '/persistent:no'], 20000);
      if (r.ok) { steps.push(`Signed in to ${p.unc} as ${user} (no password)`); return { ok: true }; }
      return { ok: false, err: netError(r) };
    };

    let res = await tryUser(GUEST);
    if (res.ok) return finish(p.unc);
    if (UNREACHABLE.has(res.err.code)) return { ok: false, error: `Machine not reachable (${p.host})` };
    if (res.err.code === SHARE_MISSING) return { ok: false, error: `Share "${p.share}" not found on ${p.host}` };
    if (res.err.guestBlocked) return blocked();

    // Another sign-in to this machine is in the way: drop it, then sign in as guest again.
    const list = await run(net, ['use'], 10000);
    const toHost = parseNetUse(list.stdout).filter((c) => same(c.remote.split('\\')[2], p.host));
    const drives = toHost.filter((c) => c.local);
    for (const c of toHost.filter((x) => !x.local)) {
      await run(net, ['use', c.remote, '/delete', '/y'], 10000);
      steps.push(`Signed out of ${c.remote}`);
    }
    if (!toHost.some((c) => same(c.remote, `\\\\${p.host}\\IPC$`))) {
      await run(net, ['use', `\\\\${p.host}\\IPC$`, '/delete', '/y'], 10000);
    }

    for (const user of [GUEST, `${p.host}\\${GUEST}`]) {
      res = await tryUser(user);
      if (res.ok) return finish(p.unc);
      if (res.err.guestBlocked) return blocked();
    }
    if (drives.length) {
      return { ok: false, error: `Drive ${drives.map((d) => d.local).join(', ')} is connected to ${p.host} as another user. Disconnect it and try again` };
    }
    return { ok: false, error: `Guest sign-in refused by ${p.host}: ${res.err.msg}` };

    function finish(unc) {
      created.set(unc.toLowerCase(), { platform: 'win32', target: unc });
      return { ok: true, root: unc };
    }
    function blocked() {
      return { ok: false, error: 'This PC is blocking guest sign-in (Windows 11 default). See disguise\'s "Windows File Sharing" guide to allow it' };
    }
  }

  async function mac(p, steps) {
    const mounts = parseMounts((await run('/sbin/mount', [], 10000)).stdout);
    const existing = mounts.find((m) => same(m.host, p.host) && same(m.share, p.share));
    if (existing && same(existing.user, GUEST)) {
      return { ok: true, root: existing.mountpoint };
    }
    if (existing) {
      const u = await run('/sbin/umount', [existing.mountpoint], 15000);
      if (!u.ok) return { ok: false, error: `${p.host} is connected as "${existing.user}" and that connection is in use. Eject it in Finder and try again` };
      steps.push(`Signed out of ${p.host}/${p.share} (was "${existing.user}")`);
    }
    if (!mountRoot) return { ok: false, error: 'No mount folder available' };
    const mp = path.posix.join(mountRoot, `${p.host}_${p.share}`.replace(/[^\w.-]+/g, '_'));
    await mkdir(mp);
    const share = encodeURIComponent(p.share);
    let last = '';
    for (const user of [GUEST, `${p.host};${GUEST}`]) {
      const r = await run('/sbin/mount_smbfs', ['-N', `//${encodeURIComponent(user).replace('%3B', ';')}:@${p.host}/${share}`, mp], 20000);
      if (r.ok) {
        steps.push(`Signed in to ${p.host}/${p.share} as ${user} (no password)`);
        created.set(mp, { platform: 'darwin', target: mp });
        return { ok: true, root: mp };
      }
      last = (r.stderr || r.stdout).trim().split(/\r?\n/).pop() || `mount failed (${r.code})`;
      if (/no route|timed out|host is down|could not resolve|unreachable/i.test(last)) {
        return { ok: false, error: `Machine not reachable (${p.host})` };
      }
    }
    return { ok: false, error: `Guest sign-in refused by ${p.host}: ${last}` };
  }

  // Returns { ok, dir (local path to use), steps, error }. Non-share paths pass through.
  function prepare(dir) {
    const steps = [];
    const p = parseShare(dir);
    if (!p || (platform !== 'win32' && platform !== 'darwin')) return Promise.resolve({ ok: true, dir, steps });
    const key = `${p.host}\\${p.share}`.toLowerCase();
    if (!inflight.has(key)) {
      const job = (platform === 'win32' ? windows(p, steps) : mac(p, steps))
        .catch((err) => ({ ok: false, error: err.message }))
        .finally(() => inflight.delete(key));
      inflight.set(key, job.then((r) => ({ ...r, steps: [...steps] })));
    }
    const join = platform === 'win32' ? path.win32.join : path.posix.join;
    return inflight.get(key).then((r) => (r.ok ? { ...r, dir: join(r.root, ...p.sub) } : r));
  }

  // Signs out of everything this app signed in to.
  function cleanupSync(execFileSync) {
    for (const c of created.values()) {
      try {
        if (c.platform === 'win32') execFileSync(net, ['use', c.target, '/delete', '/y'], { timeout: 5000, windowsHide: true, stdio: 'ignore' });
        else execFileSync('/sbin/umount', [c.target], { timeout: 5000, stdio: 'ignore' });
      } catch { /* already gone */ }
    }
    created.clear();
  }

  return { prepare, cleanupSync };
}

module.exports = { createConnector, parseShare, parseNetUse, parseMounts };
