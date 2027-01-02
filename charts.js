// Drawing only. Every figure comes from the exported session, see DashboardExport.cs.
const NS = 'http://www.w3.org/2000/svg';
const el = (name, attrs = {}, text) => {
  const e = document.createElementNS(NS, name);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (text != null) e.textContent = text;
  return e;
};
const linePath = (xs, ys, step) => {
  let d = '', open = false;
  for (let i = 0; i < xs.length; i++) {
    if (ys[i] == null) { open = false; continue; }
    d += (open ? (step ? `H${xs[i].toFixed(1)}V` : 'L' + xs[i].toFixed(1) + ' ') : 'M' + xs[i].toFixed(1) + ' ') + ys[i].toFixed(1);
    open = true;
  }
  return d;
};

/* A chart over the track position. spec: {h, min, max, ticks, fmt, series:[{y, color, width, step}], area, axis}
   view: {at:[metres], from, to, corners}. Returns {move(metre)}. */
function trackChart(host, spec, view, onPick) {
  const w = host.clientWidth, h = spec.h + (spec.axis ? 22 : 4), L = 44, R = 8;
  const svg = el('svg', { viewBox: `0 0 ${w} ${h}`, height: h, role: 'img', 'aria-label': spec.name });
  const X = m => L + (m - view.from) / (view.to - view.from) * (w - L - R);
  const Y = v => 9 + (spec.max - v) / (spec.max - spec.min) * (spec.h - 14);
  const clip = 'c' + Math.random().toString(36).slice(2);
  const cp = el('clipPath', { id: clip }); cp.append(el('rect', { x: L, y: 0, width: w - L - R, height: spec.h })); svg.append(cp);
  for (const t of spec.ticks) {
    svg.append(el('line', { x1: L, x2: w - R, y1: Y(t), y2: Y(t), stroke: 'var(--line)' }));
    svg.append(el('text', { x: L - 8, y: Y(t) + 4, 'text-anchor': 'end' }, spec.fmt(t)));
  }
  let last = -99;
  for (const c of view.corners) {
    if (c.apex == null || c.apex < view.from || c.apex > view.to) continue;
    const x = X(c.apex);
    svg.append(el('line', { x1: x, x2: x, y1: 0, y2: spec.h, stroke: 'var(--line)' }));
    if (spec.axis && x - last > 20) { svg.append(el('text', { x, y: h - 5, 'text-anchor': 'middle' }, c.number)); last = x; }
  }
  const g = el('g', { 'clip-path': `url(#${clip})` }), xs = view.at.map(X);
  if (spec.area) {
    const y0 = Y(0);
    [['var(--loss)', v => Math.max(v, 0)], ['var(--gain)', v => Math.min(v, 0)]].forEach(([fill, f]) =>
      g.append(el('path', { d: `M${xs[0]} ${y0}` + linePath(xs, spec.area.map(v => Y(f(v)))).replace('M', 'L') + `L${xs.at(-1)} ${y0}Z`, fill, opacity: .3 })));
  }
  for (const s of spec.series) if (s.y) g.append(el('path', { d: linePath(xs, s.y.map(v => v == null ? null : Y(v)), s.step), fill: 'none', stroke: s.color, 'stroke-width': s.width || 2, 'stroke-linejoin': 'round' }));
  svg.append(g);
  const hair = el('line', { y1: 0, y2: spec.h, stroke: 'var(--ink)', 'stroke-width': 1.5 }); svg.append(hair);
  const pick = e => { const r = svg.getBoundingClientRect(); onPick(Math.min(view.to, Math.max(view.from, view.from + (e.clientX - r.left - L) / (w - L - R) * (view.to - view.from))), e.type); };
  svg.addEventListener('pointermove', pick); svg.addEventListener('pointerdown', pick);
  host.append(svg);
  return { move(m) { const x = X(m), on = m >= view.from && m <= view.to; hair.setAttribute('x1', x); hair.setAttribute('x2', x); hair.style.display = on ? '' : 'none'; } };
}

/* The driven line, north up. colors: one CSS colour per point. Returns {move(own, ref)} in point indexes. */
function trackMap(host, curve, colors, opts) {
  host.replaceChildren();
  if (!curve?.east) { host.textContent = 'Dieses Spiel liefert für diese Runde keine Streckenkarte.'; return { move() {} }; }
  const w = host.clientWidth, h = host.clientHeight, pad = 34, { east, north } = curve;
  const x0 = Math.min(...east), x1 = Math.max(...east), y0 = Math.min(...north), y1 = Math.max(...north);
  const k = Math.min((w - 2 * pad) / (x1 - x0), (h - 2 * pad) / (y1 - y0));
  const px = east.map(e => (w - (x1 - x0) * k) / 2 + (e - x0) * k), py = north.map(n => (h - (y1 - y0) * k) / 2 + (y1 - n) * k);
  const svg = el('svg', { viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': opts.name });
  const width = Math.max(7, Math.min(16, w / 75)), n = px.length;
  svg.append(el('path', { d: linePath(px, py) + 'Z', fill: 'none', stroke: 'var(--track)', 'stroke-width': width + 7, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
  for (let i = 0; i < n - 1;) {
    let j = i + 1;
    while (j < n - 1 && colors[j] === colors[i] && opts.dim(j) === opts.dim(i)) j++;
    svg.append(el('path', { d: linePath(px.slice(i, j + 1), py.slice(i, j + 1)), fill: 'none', stroke: colors[i], 'stroke-width': width, 'stroke-linejoin': 'round', opacity: opts.dim(i) ? .22 : 1 }));
    i = j;
  }
  const normal = i => {
    const a = Math.max(0, i - 3), b = Math.min(n - 1, i + 3), dx = px[b] - px[a], dy = py[b] - py[a], l = Math.hypot(dx, dy) || 1;
    return [-dy / l, dx / l];
  };
  const [sx, sy] = normal(0), r = width / 2 + 8;
  svg.append(el('line', { x1: px[0] - sx * r, y1: py[0] - sy * r, x2: px[0] + sx * r, y2: py[0] + sy * r, stroke: 'var(--ink)', 'stroke-width': 4 }));
  const clear = (x, y) => { let m = 1e9; for (let i = 0; i < n; i += 4) m = Math.min(m, Math.hypot(px[i] - x, py[i] - y)); return m; };
  const placed = [];
  const room = ([x, y]) => Math.min(clear(x, y), ...placed.map(p => Math.hypot(p[0] - x, p[1] - y) - 8));
  for (const c of opts.corners) {
    if (c.apex == null) continue;
    const i = Math.round(c.apex / opts.step), [nx, ny] = normal(i), d = width / 2 + 19;
    const [x, y] = [[px[i] + nx * d, py[i] + ny * d], [px[i] - nx * d, py[i] - ny * d]].sort((a, b) => room(b) - room(a))[0];
    const hot = opts.hot.includes(c.number);
    if (!hot && clear(x, y) < width / 2 + 12) continue;
    placed.push([x, y]);
    const g = el('g', { style: opts.onCorner ? 'cursor:pointer' : '' });
    g.append(el('circle', { cx: x, cy: y, r: 14, fill: hot ? opts.tone?.(c.number) ?? 'var(--loss)' : 'var(--raise)' }));
    g.append(el('text', { x, y: y + 5, 'text-anchor': 'middle', style: hot ? 'fill:var(--bg);font-weight:700' : 'font-weight:600' }, c.number));
    if (opts.onCorner) g.addEventListener('click', e => { e.stopPropagation(); opts.onCorner(c.number); }); svg.append(g);
  }
  const ref = el('circle', { r: width * .62, fill: 'var(--ref)', stroke: 'var(--panel)', 'stroke-width': 3 }), own = el('circle', { r: width * .78, fill: 'var(--ink)', stroke: 'var(--panel)', 'stroke-width': 3 });
  if (opts.onPick) {
    svg.append(ref, own);
    const near = (e, use) => {
      const b = svg.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top; let best = 0, m = 1e9;
      for (let i = 0; i < n; i++) { const d = Math.hypot(px[i] - x, py[i] - y); if (d < m) { m = d; best = i; } }
      if (m < 45) use(best * opts.step);
    }, pick = e => near(e, m => opts.onPick(m, e.type));
    if (opts.onTrack) { svg.style.cursor = 'pointer'; svg.addEventListener('click', e => near(e, opts.onTrack)); }
    svg.addEventListener('pointermove', pick); svg.addEventListener('pointerdown', pick);
  }
  host.append(svg);
  const put = (c, f) => { const i = Math.min(n - 2, Math.floor(f)), t = f - i; c.setAttribute('cx', px[i] + (px[i + 1] - px[i]) * t); c.setAttribute('cy', py[i] + (py[i + 1] - py[i]) * t); };
  return { move(a, b) { put(own, a); ref.style.display = b == null ? 'none' : ''; if (b != null) put(ref, b); } };
}

/* The place over the time of a session, first place on top. places: [{time, position}], one entry per change. */
function placeChart(host, places, duration, cars) {
  const w = host.clientWidth, h = 240, L = 44, R = 12, top = 14, bottom = h - 30;
  const all = places.map(p => p.position), first = Math.max(1, Math.min(...all) - 1), last = Math.max(first + 2, Math.min(cars ?? Infinity, Math.max(...all) + 1));
  const X = t => L + t / (duration || 1) * (w - L - R), Y = p => top + (p - first) / (last - first) * (bottom - top);
  const svg = el('svg', { viewBox: `0 0 ${w} ${h}`, height: h, role: 'img', 'aria-label': `Platz über die Zeit, von ${all[0]} auf ${all.at(-1)}` });
  const step = Math.max(1, Math.ceil((last - first) / 6));
  for (let p = first; p <= last; p += step) svg.append(el('line', { x1: L, x2: w - R, y1: Y(p), y2: Y(p), stroke: 'var(--line)' }), el('text', { x: L - 8, y: Y(p) + 4, 'text-anchor': 'end' }, p));
  const minutes = duration / 60, tick = [1, 2, 5, 10, 15, 30, 60, 120, 240].find(m => minutes / m <= 8) || 480;
  for (let m = 0; m <= minutes; m += tick) svg.append(el('text', { x: X(m * 60), y: h - 6, 'text-anchor': !m ? 'start' : X(m * 60) > w - 40 ? 'end' : 'middle' }, m ? m + ' min' : 'Start'));
  svg.append(el('path', { d: linePath([...places.map(p => X(p.time)), X(duration)], [...all, all.at(-1)].map(Y), true), fill: 'none', stroke: 'var(--ink)', 'stroke-width': 3, 'stroke-linejoin': 'round' }));
  svg.append(el('circle', { cx: X(duration), cy: Y(all.at(-1)), r: 7, fill: 'var(--best)', stroke: 'var(--panel)', 'stroke-width': 2 }));
  host.append(svg);
}
