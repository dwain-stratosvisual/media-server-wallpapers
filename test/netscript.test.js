// Run: node test/netscript.test.js <outDir>   (writes generated scripts for the PowerShell checks)
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const N = require('../src/netscript.js');
const D = require('../src/discover.js');

global.window = global;
require('../src/examples.js');
const out = process.argv[2] || '/tmp/nettest';

function passion() {
  const s = global.EXAMPLES.passionShow();
  s.network = { ports: {}, renameComputer: true };
  return s;
}

const tests = {
  'default adapter from port letter': () => {
    assert.strictEqual(N.defaultAdapterFor('A - d3Net'), 'A');
    assert.strictEqual(N.defaultAdapterFor('E - Media'), 'E');
    assert.strictEqual(N.defaultAdapterFor('Trunk - d3Net'), '');
    assert.strictEqual(N.defaultAdapterFor('Media'), '');
  },
  'port labels are unique across machines': () => {
    assert.deepStrictEqual(N.portLabels(passion()), ['A - d3Net', 'B - sACN', 'C - Media', 'E - Media', 'D - Media', 'Trunk - d3Net', 'Trunk - sACN', 'Trunk - Media', 'Media']);
  },
  'GX3+ plan maps A,B,C,E': () => {
    const p = N.plan(passion(), passion().machines[0]);
    assert.deepStrictEqual(p.adapters.map((a) => [a.match, a.addresses[0].ip, a.addresses[0].prefix]), [['A', '192.168.10.201', 24], ['B', '192.168.20.201', 24], ['C', '192.168.30.201', 24], ['E', '192.168.30.221', 24]]);
    assert.deepStrictEqual(p.skipped, []);
  },
  'editor trunk ports skipped until an adapter is set': () => {
    const s = passion();
    const r = N.validateMachine(s, s.machines[7]);
    assert.ok(r.errors.includes('No ports have a current adapter name set'));
    s.network.ports['Media'] = { adapter: '100G' };
    const r2 = N.validateMachine(s, s.machines[7]);
    assert.deepStrictEqual(r2.errors, []);
    assert.ok(r2.warnings[0].includes('Trunk - d3Net'));
  },
  'shared adapter warns and gets all IPs, first gateway': () => {
    const s = passion();
    ['Trunk - d3Net', 'Trunk - sACN', 'Trunk - Media'].forEach((l, k) => (s.network.ports[l] = { adapter: 'T', gateway: k === 1 ? '192.168.20.1' : '' }));
    const a = N.plan(s, s.machines[7]).adapters[0];
    assert.strictEqual(a.addresses.length, 3);
    assert.strictEqual(a.gateway, '192.168.20.1');
    assert.ok(N.validateMachine(s, s.machines[7]).warnings.some((w) => w.includes('no VLAN')));
  },
  'PC name rules': () => {
    const s = passion();
    const m = s.machines[0];
    for (const [name, ok] of [['passion-dir', true], ['GX3-4488', true], ['passion-rackeditor', false], ['-bad', false], ['bad-', false], ['has space', false], ['12345', false], ['', false]]) {
      m.pcName = name;
      assert.strictEqual(N.validateMachine(s, m).errors.length === 0, ok, name);
    }
    s.network.renameComputer = false;
    m.pcName = 'passion-rackeditor';
    assert.deepStrictEqual(N.validateMachine(s, m).errors, []);
  },
  'bad IP, gateway, DNS reported': () => {
    const s = passion();
    s.machines[0].ports[0].ip = '192.168.10.300';
    s.network.ports['B - sACN'] = { gateway: 'x', dns: '8.8.8.8, nope' };
    const e = N.validateMachine(s, s.machines[0]).errors.join('|');
    assert.ok(e.includes('192.168.10.300') && e.includes('gateway "x"') && e.includes('DNS "nope"'), e);
  },
  'duplicate IPs and names across machines': () => {
    const s = passion();
    s.machines[1].ports[0].ip = '192.168.10.201';
    s.machines[2].pcName = 'passion-dir';
    const r = N.validateShow(s);
    assert.ok(r[0].errors.some((x) => x.includes('192.168.10.201') && x.includes('2')));
    assert.ok(r[1].errors.some((x) => x.includes('machine 1')));
    assert.ok(r[2].errors.some((x) => x.includes('PC name')));
    assert.deepStrictEqual(r[3].errors, []);
  },
  'quotes in names are escaped for PowerShell': () => {
    const s = passion();
    s.name = "Bob's \u2018show\u2019";
    const ps = N.buildPs1(s, s.machines[0], { number: 1 });
    assert.ok(ps.includes("$Show = 'Bob''s \u2018\u2018show\u2019\u2019'"));
  },
  'files: bat is CRLF and calls its ps1': () => {
    const s = passion();
    const files = N.buildFiles(s, s.machines[0], { number: 1, baseName: '01_Director_passion-dir' });
    assert.deepStrictEqual(files.map((f) => f.name), ['01_Director_passion-dir_Configure-Network.bat', '01_Director_passion-dir_Configure-Network.ps1']);
    assert.ok(files[0].text.includes('-File "%~dp001_Director_passion-dir_Configure-Network.ps1"'));
    assert.ok(!/[^\r]\n/.test(files[0].text) && !/[^\r]\n/.test(files[1].text));
    assert.ok(files[1].bom && !files[0].bom);
  },
  'rename to port name: uses the port label as the new adapter name': () => {
    const s = passion();
    s.machines.slice(0, 5).forEach((m) => (m.ports[3].port = 'E - Content 100Gbit'));
    s.network.ports['E - Content 100Gbit'] = { renameToPort: true };
    const a = N.plan(s, s.machines[0]).adapters;
    assert.deepStrictEqual([a[3].match, a[3].rename], ['E', 'E - Content 100Gbit']);
    assert.strictEqual(a[0].rename, '');
    assert.deepStrictEqual(N.validateMachine(s, s.machines[0]), { errors: [], warnings: [] });
    assert.ok(N.buildPs1(s, s.machines[0], { number: 1 }).includes("Rename = 'E - Content 100Gbit'"));
    assert.strictEqual(N.plan(s, s.machines[5]).adapters[3].rename, '', 'GX3 D port not ticked');
  },
  'rename to port name: bad names and shared adapters are errors': () => {
    const s = passion();
    s.machines[0].ports[2].port = 'C - "media"';
    s.network.ports['C - "media"'] = { renameToPort: true };
    assert.ok(N.validateMachine(s, s.machines[0]).errors.some((e) => e.includes('quotes')));
    const t = passion();
    ['Trunk - d3Net', 'Trunk - sACN'].forEach((l) => (t.network.ports[l] = { adapter: 'T', renameToPort: true }));
    assert.ok(N.validateMachine(t, t.machines[7]).errors.some((e) => e.includes('Untick rename')));
  },
  'v1.3.0 shows: old rename text turns into the tick box': () => {
    const s = passion();
    s.network.ports['E - Media'] = { rename: 'E - Content 100Gbit' };
    assert.strictEqual(N.portSettings(s, 'E - Media').renameToPort, true);
    assert.strictEqual('rename' in N.portSettings(s, 'E - Media'), false);
    assert.strictEqual(N.portSettings(s, 'A - d3Net').renameToPort, false);
  },
  'discover: host list and query packet': () => {
    const h = D.hostList('192.168.10.50', 24);
    assert.strictEqual(h.length, 253);
    assert.strictEqual(h[0], '192.168.10.1');
    assert.strictEqual(h[h.length - 1], '192.168.10.254');
    assert.ok(!h.includes('192.168.10.50'));
    assert.strictEqual(D.hostList('169.254.7.9', 16).length, 65533);
    assert.strictEqual(D.hostList('10.0.0.5', 8).length, 65533, 'capped to /16');
    const q = D.buildQuery(0x1234);
    assert.strictEqual(q.toString('hex'), '123400000001000000000000' + '20434b' + '41'.repeat(30) + '00' + '00210001');
  },
  'discover: parse node status reply': () => {
    const name = (n, suffix, flags) => { const b = Buffer.alloc(18); b.write(n.padEnd(15, ' '), 0, 'latin1'); b[15] = suffix; b.writeUInt16BE(flags, 16); return b; };
    const names = [name('GX3-4488', 0x00, 0x0400), name('WORKGROUP', 0x00, 0x8400), name('GX3-4488', 0x20, 0x0400)];
    const hdr = Buffer.from('123484000000000100000000', 'hex');
    const qname = Buffer.concat([Buffer.from([0x20]), Buffer.from('CK' + 'A'.repeat(30)), Buffer.from([0])]);
    const rr = Buffer.from('00210001000000000000', 'hex');
    const mac = Buffer.from('3cecef12ab9c', 'hex');
    const reply = Buffer.concat([hdr, qname, rr, Buffer.from([names.length]), ...names, mac, Buffer.alloc(40)]);
    assert.deepStrictEqual(D.parseReply(reply), { name: 'GX3-4488', workgroup: 'WORKGROUP', mac: '3C:EC:EF:12:AB:9C' });
    assert.strictEqual(D.parseReply(Buffer.alloc(20)), null);
    assert.strictEqual(D.maskToPrefix('255.255.0.0'), 16);
  },
};

let failed = 0;
for (const [n, fn] of Object.entries(tests)) {
  try { fn(); console.log('PASS', n); } catch (e) { failed++; console.log('FAIL', n, '-', e.message); }
}
console.log(`netscript tests: ${Object.keys(tests).length - failed}/${Object.keys(tests).length} passed`);

// Write sample scripts for the PowerShell harness.
fs.mkdirSync(out, { recursive: true });
const s = passion();
s.network.ports['C - Media'] = { gateway: '192.168.30.1', dns: '192.168.30.1, 8.8.8.8' };
s.network.ports['Media'] = { adapter: 'Zz' };
s.machines.forEach((m) => m.ports.forEach((p) => { if (p.port === 'E - Media' || p.port === 'D - Media') p.port = p.port[0] + ' - Content 100Gbit'; }));
s.network.ports['E - Content 100Gbit'] = { renameToPort: true };
s.network.ports['D - Content 100Gbit'] = { adapter: 'D', renameToPort: true };
[[0, 'gx3plus'], [5, 'gx3'], [7, 'editor']].forEach(([i, tag]) => {
  N.buildFiles(s, s.machines[i], { number: i + 1, baseName: tag }).forEach((f) => {
    fs.writeFileSync(path.join(out, f.name), Buffer.concat([f.bom ? Buffer.from([0xef, 0xbb, 0xbf]) : Buffer.alloc(0), Buffer.from(f.text)]));
  });
});
process.exit(failed ? 1 : 0);
