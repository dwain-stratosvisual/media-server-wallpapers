// Finds Windows machines on a subnet with NetBIOS node-status queries (UDP 137).
// Each reply carries the machine's computer name and MAC address.
const dgram = require('dgram');
const os = require('os');

const MAX_HOSTS = 65534;

function ipToInt(ip) {
  return ip.split('.').reduce((n, o) => ((n << 8) | Number(o)) >>> 0, 0);
}
function intToIp(n) {
  return [24, 16, 8, 0].map((s) => (n >>> s) & 255).join('.');
}
function maskToPrefix(mask) {
  return ipToInt(mask).toString(2).replace(/0+$/, '').length;
}

function listInterfaces() {
  const out = [];
  Object.entries(os.networkInterfaces()).forEach(([name, addrs]) => {
    (addrs || []).forEach((a) => {
      if (a.family !== 'IPv4' && a.family !== 4) return;
      if (a.internal) return;
      out.push({ name, address: a.address, prefix: maskToPrefix(a.netmask), mac: a.mac });
    });
  });
  return out;
}

// Host addresses on address/prefix, excluding network/broadcast and the local address.
function hostList(address, prefix) {
  prefix = Math.max(16, Math.min(32, Number(prefix)));
  const size = 2 ** (32 - prefix);
  const net = (ipToInt(address) & (size === 2 ** 32 ? 0 : ~(size - 1) >>> 0)) >>> 0;
  const first = size > 2 ? net + 1 : net;
  const last = size > 2 ? net + size - 2 : net + size - 1;
  const self = ipToInt(address);
  const hosts = [];
  for (let n = first; n <= last && hosts.length < MAX_HOSTS; n++) if (n !== self) hosts.push(intToIp(n));
  return hosts;
}

function buildQuery(id) {
  const b = Buffer.alloc(50);
  b.writeUInt16BE(id & 0xffff, 0);
  b.writeUInt16BE(0x0000, 2); // flags
  b.writeUInt16BE(1, 4); // questions
  b[12] = 0x20;
  const raw = Buffer.alloc(16); // "*" + 15 nulls
  raw[0] = 0x2a;
  for (let i = 0; i < 16; i++) {
    b[13 + i * 2] = 0x41 + (raw[i] >> 4);
    b[14 + i * 2] = 0x41 + (raw[i] & 0x0f);
  }
  b[45] = 0;
  b.writeUInt16BE(0x21, 46); // NBSTAT
  b.writeUInt16BE(0x01, 48); // IN
  return b;
}

// Returns { name, workgroup, mac } or null.
function parseReply(buf) {
  try {
    if (buf.length < 57 || buf.readUInt16BE(6) < 1) return null;
    let o = 12;
    if ((buf[o] & 0xc0) === 0xc0) o += 2;
    else { while (buf[o] !== 0) o += buf[o] + 1; o += 1; }
    if (buf.readUInt16BE(o) !== 0x21) return null;
    o += 10; // type, class, ttl, rdlength
    const count = buf[o];
    o += 1;
    let name = '';
    let workgroup = '';
    for (let i = 0; i < count && o + 18 <= buf.length; i++, o += 18) {
      const n = buf.toString('latin1', o, o + 15).replace(/[\s\0]+$/, '');
      const suffix = buf[o + 15];
      const group = (buf.readUInt16BE(o + 16) & 0x8000) !== 0;
      if (suffix === 0x00 && !group && !name) name = n;
      if (suffix === 0x00 && group && !workgroup) workgroup = n;
    }
    let mac = '';
    if (o + 6 <= buf.length) {
      mac = [...buf.subarray(o, o + 6)].map((x) => x.toString(16).padStart(2, '0')).join(':').toUpperCase();
      if (mac === '00:00:00:00:00:00') mac = '';
    }
    return name ? { name, workgroup, mac } : null;
  } catch {
    return null;
  }
}

// opts: { address, prefix, rate (packets/s), waitMs, onProgress(sent,total,found), onFound(host), isCancelled() }
function scan(opts) {
  const hosts = hostList(opts.address, opts.prefix);
  const rate = opts.rate || 2000;
  const waitMs = opts.waitMs || 2500;
  const found = new Map();
  return new Promise((resolve, reject) => {
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: false });
    let timer = null;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearInterval(timer);
      try { sock.close(); } catch { /* closed */ }
      resolve({ total: hosts.length, hosts: [...found.values()] });
    };
    sock.on('error', (err) => {
      if (done) return;
      done = true;
      clearInterval(timer);
      try { sock.close(); } catch { /* closed */ }
      reject(err);
    });
    sock.on('message', (msg, rinfo) => {
      const r = parseReply(msg);
      if (!r || found.has(rinfo.address)) return;
      const host = { ip: rinfo.address, ...r };
      found.set(rinfo.address, host);
      if (opts.onFound) opts.onFound(host);
    });
    sock.bind({ address: opts.address, port: 0 }, () => {
      const query = buildQuery(Math.floor(Math.random() * 65535));
      let i = 0;
      const tick = 20;
      const perTick = Math.max(1, Math.round((rate * tick) / 1000));
      timer = setInterval(() => {
        if (opts.isCancelled && opts.isCancelled()) { finish(); return; }
        for (let k = 0; k < perTick && i < hosts.length; k++, i++) {
          sock.send(query, 137, hosts[i], () => {});
        }
        if (opts.onProgress) opts.onProgress(i, hosts.length, found.size);
        if (i >= hosts.length) {
          clearInterval(timer);
          setTimeout(finish, waitMs);
        }
      }, tick);
    });
  });
}

module.exports = { listInterfaces, hostList, buildQuery, parseReply, scan, maskToPrefix };
