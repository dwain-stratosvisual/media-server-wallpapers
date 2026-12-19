// Builds the per-machine network configuration script (PowerShell + .bat launcher)
// and validates the show's network settings.
(function (root) {
  const IP_RE = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
  const NAME_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,13}[A-Za-z0-9])?$/;

  function defaultAdapterFor(label) {
    const m = String(label || '').match(/^\s*([A-Za-z])\s*-/);
    return m ? m[1].toUpperCase() : '';
  }

  function portLabels(show) {
    const seen = new Map();
    show.machines.forEach((m) => (m.ports || []).forEach((p) => {
      const label = String(p.port || '').trim();
      if (label && !seen.has(label.toLowerCase())) seen.set(label.toLowerCase(), label);
    }));
    return [...seen.values()];
  }

  function portSettings(show, label) {
    const all = (show.network && show.network.ports) || {};
    const key = Object.keys(all).find((k) => k.toLowerCase() === String(label).trim().toLowerCase());
    return Object.assign({ adapter: defaultAdapterFor(label), prefix: 24, gateway: '', dns: '', rename: '' }, key ? all[key] : {});
  }

  function splitList(v) {
    return String(v || '').split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
  }

  // Groups a machine's ports by Windows adapter.
  function plan(show, m) {
    const adapters = [];
    const skipped = [];
    (m.ports || []).forEach((p) => {
      const label = String(p.port || '').trim();
      if (!label && !p.ip) return;
      const st = portSettings(show, label);
      const match = String(st.adapter || '').trim();
      if (!match) { skipped.push(label || '(unnamed port)'); return; }
      let a = adapters.find((x) => x.match.toLowerCase() === match.toLowerCase());
      if (!a) { a = { match, ports: [], addresses: [], gateway: '', dns: [], rename: '', renames: [] }; adapters.push(a); }
      a.ports.push(label);
      a.addresses.push({ ip: String(p.ip || '').trim(), prefix: Number(st.prefix) || 24 });
      if (!a.gateway && st.gateway) a.gateway = String(st.gateway).trim();
      const rn = String(st.rename || '').trim();
      if (rn && !a.renames.includes(rn)) a.renames.push(rn);
      if (!a.rename && rn) a.rename = rn;
      splitList(st.dns).forEach((d) => { if (!a.dns.includes(d)) a.dns.push(d); });
    });
    return { adapters, skipped };
  }

  // Mirrors the script's Find-Adapter rule: exact name, or name starting with match + space/hyphen.
  function adapterMatches(match, name) {
    const m = String(match).toLowerCase();
    const n = String(name).toLowerCase();
    return n === m || (n.startsWith(m) && /^[\s-]/.test(n.slice(m.length)));
  }

  function validateMachine(show, m) {
    const errors = [];
    const warnings = [];
    const name = String(m.pcName || '').trim();
    const rename = !show.network || show.network.renameComputer !== false;
    if (rename) {
      if (!name) errors.push('PC name is empty');
      else if (name.length > 15) errors.push(`PC name "${name}" is ${name.length} characters (Windows allows 15)`);
      else if (!NAME_RE.test(name) || /^\d+$/.test(name)) errors.push(`PC name "${name}" can only use letters, numbers and hyphens, not at the start or end`);
    }
    const p = plan(show, m);
    if (!p.adapters.length) errors.push('No ports have a Windows adapter set');
    p.adapters.forEach((a) => {
      a.addresses.forEach((ad, k) => {
        if (!IP_RE.test(ad.ip)) errors.push(`${a.ports[k]}: "${ad.ip || '(blank)'}" is not a valid IP`);
        if (!(ad.prefix >= 1 && ad.prefix <= 32)) errors.push(`${a.ports[k]}: invalid subnet`);
      });
      if (a.gateway && !IP_RE.test(a.gateway)) errors.push(`Adapter ${a.match}: gateway "${a.gateway}" is not a valid IP`);
      a.dns.filter((d) => !IP_RE.test(d)).forEach((d) => errors.push(`Adapter ${a.match}: DNS "${d}" is not a valid IP`));
      if (a.renames.length > 1) errors.push(`${a.ports.join(', ')} share adapter "${a.match}" but have different new names: ${a.renames.join(' / ')}`);
      if (a.rename) {
        if (a.rename.length > 64) errors.push(`New adapter name "${a.rename}" is longer than 64 characters`);
        else if (/[\x00-\x1f"\\/]/.test(a.rename)) errors.push(`New adapter name "${a.rename}" can't contain quotes, slashes or backslashes`);
        else if (!adapterMatches(a.match, a.rename)) warnings.push(`New adapter name "${a.rename}" doesn't start with "${a.match}", so this script won't find that adapter if you run it again`);
      }
      if (a.ports.length > 1) warnings.push(`${a.ports.join(', ')} all go on adapter "${a.match}". All of those IPs are added to that one adapter (no VLAN tagging)`);
    });
    const targets = p.adapters.filter((a) => a.rename).map((a) => a.rename.toLowerCase());
    targets.filter((t, k) => targets.indexOf(t) !== k).forEach((t) => errors.push(`Two adapters would both be renamed "${t}"`));
    if (p.skipped.length) warnings.push(`Not configured (no Windows adapter set): ${p.skipped.join(', ')}`);
    return { errors, warnings };
  }

  // Duplicate IPs / PC names across the whole show.
  function validateShow(show) {
    const result = show.machines.map((m) => validateMachine(show, m));
    const ips = new Map();
    const names = new Map();
    show.machines.forEach((m, i) => {
      plan(show, m).adapters.forEach((a) => a.addresses.forEach((ad) => {
        if (!IP_RE.test(ad.ip)) return;
        if (!ips.has(ad.ip)) ips.set(ad.ip, new Set());
        ips.get(ad.ip).add(i);
      }));
      const n = String(m.pcName || '').trim().toLowerCase();
      if (n) { if (!names.has(n)) names.set(n, []); names.get(n).push(i); }
    });
    ips.forEach((set, ip) => {
      if (set.size > 1) set.forEach((i) => result[i].errors.push(`IP ${ip} is also used by machine ${[...set].filter((j) => j !== i).map((j) => j + 1).join(', ')}`));
    });
    names.forEach((list) => {
      if (list.length > 1) list.forEach((i) => result[i].errors.push(`PC name is also used by machine ${list.filter((j) => j !== i).map((j) => j + 1).join(', ')}`));
    });
    return result;
  }

  // PowerShell single-quoted literal (curly quotes also end PS strings, so they are doubled too).
  const q = (v) => "'" + String(v == null ? '' : v).replace(/['\u2018\u2019\u201A\u201B]/g, (c) => c + c) + "'";
  const qList = (arr) => '@(' + arr.map(q).join(', ') + ')';

  function buildPs1(show, m, opts) {
    const p = plan(show, m);
    const rename = !show.network || show.network.renameComputer !== false;
    const adapterLines = p.adapters.map((a) => {
      const addrs = a.addresses.map((ad) => `@{ IP = ${q(ad.ip)}; Prefix = ${ad.prefix} }`).join(', ');
      return `  @{ Ports = ${qList(a.ports)}; Match = ${q(a.match)}; Addresses = @(${addrs}); Gateway = ${q(a.gateway)}; Dns = ${qList(a.dns)}; Rename = ${q(a.rename)} }`;
    });
    const lines = [
      `# Network setup script generated by Media Server Wallpapers ${opts.version || ''}`.trimEnd(),
      `# Show: ${String(show.name || '').replace(/[\r\n]/g, ' ')}`,
      `# Machine ${opts.number}: ${String(m.role || '').replace(/[\r\n]/g, ' ')} -> ${String(m.pcName || '').replace(/[\r\n]/g, ' ')}`,
      '# Sets static IPs on each adapter, renames adapters and the computer if set, then asks to restart.',
      '',
      `$Show = ${q(show.name)}`,
      `$Role = ${q(m.role)}`,
      `$NewName = ${q(String(m.pcName || '').trim())}`,
      `$RenameComputer = ${rename ? '$true' : '$false'}`,
      `$NotConfigured = ${qList(p.skipped)}`,
      '$Adapters = @(',
      adapterLines.join(',\n'),
      ')',
      '',
      PS_BODY,
    ];
    return lines.join('\n');
  }

  const PS_BODY = String.raw`$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Host 'Asking for administrator rights...'
  Start-Process powershell.exe -Verb RunAs -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"{0}"' -f $PSCommandPath))
  exit
}

$ErrorActionPreference = 'Stop'
$Host.UI.RawUI.WindowTitle = "Configure network - $Role ($NewName)"
$logName = [IO.Path]::GetFileNameWithoutExtension($PSCommandPath) + '_log.txt'
$logPath = Join-Path $PSScriptRoot $logName
try { Start-Transcript -Path $logPath -Append | Out-Null } catch {
  $logPath = Join-Path $env:TEMP $logName
  try { Start-Transcript -Path $logPath -Append | Out-Null } catch { $logPath = $null }
}

function Finish([int]$code) {
  if ($logPath) { try { Stop-Transcript | Out-Null } catch {} ; Write-Host "Log saved to $logPath" }
  Read-Host 'Press Enter to close' | Out-Null
  exit $code
}

function Find-Adapter([string]$match) {
  $all = @(Get-NetAdapter -ErrorAction SilentlyContinue)
  $exact = @($all | Where-Object { $_.Name -eq $match })
  if ($exact.Count -eq 1) { return $exact[0] }
  $pattern = '^' + [regex]::Escape($match) + '(\s|-|$)'
  $found = @($all | Where-Object { $_.Name -match $pattern })
  if ($found.Count -eq 1) { return $found[0] }
  if ($found.Count -gt 1) { throw "More than one adapter matches '$match': $(($found | ForEach-Object { $_.Name }) -join ', ')" }
  throw "No adapter matches '$match'"
}

Write-Host ''
Write-Host "  Show:          $Show"
Write-Host "  This machine:  $Role"
Write-Host "  Current name:  $env:COMPUTERNAME"
if ($RenameComputer) { Write-Host "  New name:      $NewName" }
Write-Host ''

$problems = @()
foreach ($a in $Adapters) {
  try { $a.Adapter = Find-Adapter $a.Match } catch { $problems += $_.Exception.Message }
}
foreach ($a in $Adapters) {
  if (-not $a.Adapter -or -not $a.Rename -or $a.Adapter.Name -eq $a.Rename) { continue }
  $taken = @(Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object { $_.Name -eq $a.Rename -and $_.ifIndex -ne $a.Adapter.ifIndex })
  if ($taken.Count) { $problems += "Can't rename '$($a.Adapter.Name)' to '$($a.Rename)': another adapter already has that name" }
}
if ($problems.Count) {
  Write-Host 'Nothing was changed:' -ForegroundColor Red
  $problems | ForEach-Object { Write-Host "  - $_" -ForegroundColor Red }
  Write-Host ''
  Write-Host 'Adapters on this machine:'
  Get-NetAdapter | Sort-Object Name | Format-Table -AutoSize Name, InterfaceDescription, Status, MacAddress | Out-String | Write-Host
  Write-Host 'Fix the Windows adapter names in the app and export the script again.'
  Finish 1
}

Write-Host 'Planned changes:'
foreach ($a in $Adapters) {
  $ad = $a.Adapter
  $current = @(Get-NetIPAddress -InterfaceIndex $ad.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue | ForEach-Object { "$($_.IPAddress)/$($_.PrefixLength)" }) -join ', '
  if (-not $current) { $current = 'none' }
  $new = ($a.Addresses | ForEach-Object { "$($_.IP)/$($_.Prefix)" }) -join ', '
  Write-Host ("  {0}  ->  adapter '{1}' ({2})" -f ($a.Ports -join ' + '), $ad.Name, $ad.Status)
  Write-Host "      now: $current"
  Write-Host "      new: $new" -ForegroundColor Cyan
  if ($a.Gateway) { Write-Host "      gateway: $($a.Gateway)" }
  if ($a.Dns.Count) { Write-Host "      DNS: $($a.Dns -join ', ')" }
  if ($a.Rename -and $a.Rename -ne $ad.Name) { Write-Host "      rename adapter to: '$($a.Rename)'" -ForegroundColor Cyan }
}
if ($NotConfigured.Count) { Write-Host "  Not changed: $($NotConfigured -join ', ')" -ForegroundColor DarkGray }
Write-Host ''
if ((Read-Host 'Apply these settings? Type Y and press Enter') -notmatch '^(y|yes)$') {
  Write-Host 'Cancelled. Nothing was changed.'
  Finish 0
}

$failed = 0
foreach ($a in $Adapters) {
  $idx = $a.Adapter.ifIndex
  $label = "$($a.Ports -join ' + ') ($($a.Adapter.Name))"
  try {
    Set-NetIPInterface -InterfaceIndex $idx -AddressFamily IPv4 -Dhcp Disabled
    Get-NetRoute -InterfaceIndex $idx -AddressFamily IPv4 -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Remove-NetRoute -Confirm:$false -ErrorAction SilentlyContinue
    Get-NetIPAddress -InterfaceIndex $idx -AddressFamily IPv4 -ErrorAction SilentlyContinue | Remove-NetIPAddress -Confirm:$false -ErrorAction SilentlyContinue
    $first = $true
    foreach ($addr in $a.Addresses) {
      $params = @{ InterfaceIndex = $idx; AddressFamily = 'IPv4'; IPAddress = $addr.IP; PrefixLength = $addr.Prefix }
      if ($first -and $a.Gateway) { $params.DefaultGateway = $a.Gateway }
      New-NetIPAddress @params | Out-Null
      $first = $false
    }
    if ($a.Dns.Count) { Set-DnsClientServerAddress -InterfaceIndex $idx -ServerAddresses $a.Dns }
    else { Set-DnsClientServerAddress -InterfaceIndex $idx -ResetServerAddresses }
    Write-Host "  OK    $label" -ForegroundColor Green
  } catch {
    $failed++
    Write-Host "  FAIL  $label : $($_.Exception.Message)" -ForegroundColor Red
  }
}

foreach ($a in $Adapters) {
  if (-not $a.Rename -or $a.Adapter.Name -eq $a.Rename) { continue }
  try {
    Rename-NetAdapter -Name $a.Adapter.Name -NewName $a.Rename
    Write-Host "  OK    Adapter '$($a.Adapter.Name)' renamed to '$($a.Rename)'" -ForegroundColor Green
  } catch {
    $failed++
    Write-Host "  FAIL  Rename adapter '$($a.Adapter.Name)' to '$($a.Rename)' : $($_.Exception.Message)" -ForegroundColor Red
  }
}

$renamed = $false
if ($RenameComputer -and $NewName -and ($env:COMPUTERNAME -ne $NewName)) {
  try {
    Rename-Computer -NewName $NewName -Force -WarningAction SilentlyContinue
    $renamed = $true
    Write-Host "  OK    Computer will be renamed $env:COMPUTERNAME -> $NewName after restart" -ForegroundColor Green
  } catch {
    $failed++
    Write-Host "  FAIL  Rename to $NewName : $($_.Exception.Message)" -ForegroundColor Red
  }
} elseif ($RenameComputer) {
  Write-Host "  OK    Computer is already named $NewName" -ForegroundColor Green
}

Write-Host ''
if ($failed) { Write-Host "$failed step(s) failed. See above." -ForegroundColor Yellow }
else { Write-Host 'All settings applied.' -ForegroundColor Green }
if ($renamed) { Write-Host 'The new computer name takes effect after a restart.' }
if ((Read-Host 'Restart now? Type Y and press Enter') -match '^(y|yes)$') {
  if ($logPath) { try { Stop-Transcript | Out-Null } catch {} }
  Restart-Computer -Force
  exit 0
}
Write-Host 'Restart later to finish.'
Finish $failed
`;

  function buildBat(ps1Name) {
    return [
      '@echo off',
      `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0${ps1Name}"`,
      'if errorlevel 1 pause',
      '',
    ].join('\r\n');
  }

  // Returns [{ name, text, bom }] for one machine. baseName has no extension.
  function buildFiles(show, m, opts) {
    const ps1Name = `${opts.baseName}_Configure-Network.ps1`;
    const batName = `${opts.baseName}_Configure-Network.bat`;
    return [
      { name: batName, text: buildBat(ps1Name), bom: false },
      { name: ps1Name, text: buildPs1(show, m, opts).replace(/\r?\n/g, '\r\n'), bom: true },
    ];
  }

  root.NETSCRIPT = { defaultAdapterFor, portLabels, portSettings, plan, validateMachine, validateShow, buildPs1, buildBat, buildFiles };
  if (typeof module !== 'undefined') module.exports = root.NETSCRIPT;
})(typeof window !== 'undefined' ? window : globalThis);
