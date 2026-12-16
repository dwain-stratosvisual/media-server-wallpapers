// Draws a wallpaper. All layout values are in "base" pixels for a 1080-line
// display at 100% scaling and are multiplied by the scale factor.
(function (root) {
  const FONT_REG = '"WP Sans"';
  const FONT_BOLD = '"WP Sans Bold"';
  const DESCENT = 0.236;

  const BASE = {
    right: 30,
    bottom: 68,
    rowH: 17,
    gap: 24,
    role: 36,
    label: 11,
    pcName: 16,
    model: 12,
    port: 11,
    ip: 12,
  };

  const COLORS = {
    bg: '#000000',
    line: '#3a3a3a',
    role: '#ffffff',
    label: '#808080',
    value: '#d0d0d0',
    port: '#a0a0a0',
  };

  const SCALING_OPTIONS = [100, 125, 150, 175, 200, 225, 250, 300];

  function autoScaling(height) {
    const pct = Math.round((height / 1080) * 4) * 25;
    return Math.min(300, Math.max(100, pct));
  }

  function resolveDisplay(show, m) {
    const width = Number(m.width) || Number(show.display.width) || 1920;
    const height = Number(m.height) || Number(show.display.height) || 1080;
    const sc = m.scaling || show.display.scaling || 'auto';
    const scaling = sc === 'auto' ? autoScaling(height) : Number(sc);
    return { width, height, scaling, scale: scaling / 100 };
  }

  function font(bold, size) {
    return `${size}px ${bold ? FONT_BOLD : FONT_REG}`;
  }

  function rowCount(show) {
    const maxPorts = Math.max(0, ...show.machines.map((m) => (m.ports || []).length));
    return Math.max(maxPorts, show.options.showModel ? 3 : 1);
  }

  // Column widths are shared across every machine in the show so all
  // wallpapers line up identically.
  function measureShow(ctx, show) {
    const w = (bold, size, text) => {
      ctx.font = font(bold, size);
      return ctx.measureText(String(text || '')).width;
    };
    const ms = show.machines;
    const ports = ms.flatMap((m) => m.ports || []);
    const max = (arr) => Math.max(0, ...arr);
    const leftW = max([
      w(false, BASE.label, 'PC NAME'),
      ...ms.map((m) => w(true, BASE.pcName, m.pcName)),
      ...(show.options.showModel ? [w(false, BASE.label, 'MODEL'), ...ms.map((m) => w(true, BASE.model, m.model))] : []),
    ]);
    const portW = max([w(false, BASE.label, 'PORT'), ...ports.map((p) => w(false, BASE.port, p.port))]);
    const speedW = max([w(false, BASE.label, 'SPEED'), ...ports.map((p) => w(false, BASE.port, p.speed))]);
    const ipW = max([w(false, BASE.label, 'IP'), ...ports.map((p) => w(true, BASE.ip, p.ip))]);
    const roleW = max(ms.map((m) => w(true, BASE.role, m.role)));
    const hasPorts = ports.length > 0;
    let content = leftW;
    if (hasPorts) content += BASE.gap + portW + (show.options.showSpeed ? BASE.gap + speedW : 0) + BASE.gap + ipW;
    const blockW = Math.ceil(Math.max(content, roleW));
    return { leftW, portW, speedW, ipW, blockW, extra: blockW - content, rows: rowCount(show), hasPorts };
  }

  function drawWallpaper(canvas, show, m, metrics) {
    const d = resolveDisplay(show, m);
    canvas.width = d.width;
    canvas.height = d.height;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, d.width, d.height);

    const met = metrics || measureShow(ctx, show);
    const s = d.scale;
    ctx.setTransform(s, 0, 0, s, 0, 0);
    const W = d.width / s;
    const H = d.height / s;
    const n = met.rows;
    const B = BASE.bottom;
    const RH = BASE.rowH;
    const right = W - BASE.right;
    const LX = right - met.blockW;
    const baseline = (off, size) => H - off - DESCENT * size;

    const text = (str, x, off, size, bold, color, align) => {
      ctx.font = font(bold, size);
      ctx.fillStyle = color;
      ctx.textAlign = align || 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(String(str || ''), x, baseline(off, size));
    };

    const lineY = H - B - n * RH - 26;
    ctx.fillStyle = COLORS.line;
    ctx.fillRect(LX, lineY, met.blockW, 2);

    text(m.role, right, B + n * RH + 33, BASE.role, true, COLORS.role, 'right');

    const headerOff = B + n * RH + 5;
    text('PC NAME', LX, headerOff, BASE.label, false, COLORS.label);
    text(m.pcName, LX, B + (n - 1) * RH - 2, BASE.pcName, true, COLORS.value);
    if (show.options.showModel) {
      text('MODEL', LX, B + RH + 3, BASE.label, false, COLORS.label);
      text(m.model, LX, B, BASE.model, true, COLORS.value);
    }

    if (met.hasPorts) {
      const PX = LX + met.leftW + BASE.gap + met.extra;
      const SX = PX + met.portW + BASE.gap;
      text('PORT', PX, headerOff, BASE.label, false, COLORS.label);
      if (show.options.showSpeed) text('SPEED', SX, headerOff, BASE.label, false, COLORS.label);
      text('IP', right, headerOff, BASE.label, false, COLORS.label, 'right');
      (m.ports || []).forEach((p, i) => {
        const off = B + (n - 1 - i) * RH;
        text(p.port, PX, off, BASE.port, false, COLORS.port);
        if (show.options.showSpeed) text(p.speed, SX, off, BASE.port, false, COLORS.port);
        text(p.ip, right, off, BASE.ip, true, COLORS.value, 'right');
      });
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return { display: d, blockW: met.blockW * s };
  }

  root.WP = { drawWallpaper, measureShow, resolveDisplay, autoScaling, SCALING_OPTIONS };
})(typeof window !== 'undefined' ? window : globalThis);
