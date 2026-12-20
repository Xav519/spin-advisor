// ============================================================================
// FILE: js/chart.js  (the chip-stack chart on the Results tab)
//
// WHAT THIS FILE IS FOR
// Draws one line per player showing their chips after every hand of a match,
// so you can see at a glance how a match unfolded: who was ahead, when stacks
// swung, and how the rising blinds (shaded bands) squeezed everyone.
//
// WHY IT'S HAND-MADE
// The chart is drawn directly as SVG (the web's vector drawing format) instead
// of using a charting library. That keeps the app free of outside code: every
// file is local, which matters for privacy and for running straight from disk.
//
// Also here: a crosshair and tooltip for exact values on hover, and a plain
// table version of the same numbers, for accessibility and for copying.
// ============================================================================

/* Chip-stack progression chart: one line per player across hands, blind levels as background bands,
 * dashed start-stack reference, end-of-line labels, crosshair tooltip, and a table view. */
(function (g) {
  'use strict';
  const SA = (g.SA = g.SA || {});
  // Small helper to create an SVG element with its attributes in one line.
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs, parent) => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  };
  // Rounds the top of the scale up to a "nice" number (500, 1000, 1500...) so axis labels are easy to read.
  function niceMax(v) {
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
    return 10 * p;
  }

  /* data: {series:[{name, cls, points:[{x,y}]}], levels:[{x, label}], ref: number, xLabel} */
  // Draws the chart into "host". The functions X and Y convert a hand number
  // and a chip count into a position in the picture; m holds the margins.
  function render(host, data) {
    host.innerHTML = '';
    const pts = data.series.flatMap((s) => s.points);
    if (!pts.length) { host.innerHTML = '<div class="empty">No hands in this match yet.</div>'; return; }
    const W = Math.max(320, host.clientWidth || 400), H = 230;
    const m = { l: 44, r: 74, t: 26, b: 28 };
    const xMax = Math.max(1, ...pts.map((p) => p.x));
    const yMax = niceMax(Math.max(data.ref || 0, ...pts.map((p) => p.y)) * 1.05);
    const X = (x) => m.l + (x / xMax) * (W - m.l - m.r);
    const Y = (y) => m.t + (1 - y / yMax) * (H - m.t - m.b);
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', height: H, role: 'img', 'aria-label': 'Chip stacks by hand' }, host);

    // blind-level bands (alternating) with level labels
    const lv = data.levels || [];
    lv.forEach((L, i) => {
      const x0 = X(Math.max(0, L.x - 0.5)), x1 = X(i + 1 < lv.length ? lv[i + 1].x - 0.5 : xMax);
      if (i % 2 === 1) el('rect', { x: x0, y: m.t, width: Math.max(0, x1 - x0), height: H - m.t - m.b, class: 'c-band' }, svg);
      const t = el('text', { x: x0 + 3, y: m.t - 8, class: 'c-lvl' }, svg);
      t.textContent = L.label;
    });
    // grid + y axis
    for (let k = 0; k <= 4; k++) {
      const v = (yMax / 4) * k, y = Y(v);
      el('line', { x1: m.l, x2: W - m.r, y1: y, y2: y, class: 'c-grid' }, svg);
      const t = el('text', { x: m.l - 6, y: y + 4, class: 'c-axis', 'text-anchor': 'end' }, svg);
      t.textContent = Math.round(v);
    }
    const step = Math.max(1, Math.ceil(xMax / 8));
    for (let x = 0; x <= xMax; x += step) {
      const t = el('text', { x: X(x), y: H - m.b + 16, class: 'c-axis', 'text-anchor': 'middle' }, svg);
      t.textContent = x;
    }
    const xl = el('text', { x: W - m.r, y: H - 4, class: 'c-axis', 'text-anchor': 'end' }, svg);
    xl.textContent = data.xLabel || 'hand';
    // reference line
    if (data.ref) {
      el('line', { x1: m.l, x2: W - m.r, y1: Y(data.ref), y2: Y(data.ref), class: 'c-ref' }, svg);
      const t = el('text', { x: W - m.r - 4, y: Y(data.ref) - 5, class: 'c-axis', 'text-anchor': 'end' }, svg);
      t.textContent = `start ${data.ref}`;
    }
    // lines
    const ends = [];
    data.series.forEach((s) => {
      if (!s.points.length) return;
      const d = s.points.map((p, i) => (i ? 'L' : 'M') + X(p.x).toFixed(1) + ',' + Y(p.y).toFixed(1)).join('');
      el('path', { d, class: 'c-line ' + s.cls }, svg);
      const last = s.points[s.points.length - 1];
      ends.push({ s, x: X(last.x), y: Y(last.y), v: last.y });
    });
    // Each line gets its name and final chip count at its end. If two labels would
    // overlap, the lower one is nudged down and joined to its line by a short stroke.
    // end labels with simple collision avoidance (leader lines when nudged)
    ends.sort((a, b) => a.y - b.y);
    let prevY = -Infinity;
    ends.forEach((e) => {
      const ly = Math.max(e.y, prevY + 13);
      prevY = ly;
      if (Math.abs(ly - e.y) > 2) el('line', { x1: e.x + 2, y1: e.y, x2: e.x + 8, y2: ly - 3, class: 'c-leader' }, svg);
      el('circle', { cx: e.x, cy: e.y, r: 3.5, class: 'c-dot ' + e.s.cls }, svg);
      const t = el('text', { x: e.x + 10, y: ly + 1, class: 'c-end' }, svg);
      t.textContent = `${e.s.name.slice(0, 9)} ${Math.round(e.v)}`;
    });

    // crosshair + tooltip
    const cross = el('line', { x1: 0, x2: 0, y1: m.t, y2: H - m.b, class: 'c-cross', visibility: 'hidden' }, svg);
    const dots = data.series.map((s) => el('circle', { r: 4, class: 'c-dot ' + s.cls, visibility: 'hidden' }, svg));
    const tip = document.createElement('div');
    tip.className = 'c-tip';
    tip.hidden = true;
    host.style.position = 'relative';
    host.appendChild(tip);
    // An invisible rectangle over the plot area catches the mouse, so the tooltip
    // works anywhere over the chart, not only exactly on a line.
    const hit = el('rect', { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, fill: 'transparent' }, svg);
    const move = (ev) => {
      const r = svg.getBoundingClientRect();
      const px = ((ev.clientX - r.left) / r.width) * W;
      const xi = Math.max(0, Math.min(xMax, Math.round(((px - m.l) / (W - m.l - m.r)) * xMax)));
      cross.setAttribute('x1', X(xi)); cross.setAttribute('x2', X(xi)); cross.setAttribute('visibility', 'visible');
      const rows = [];
      data.series.forEach((s, i) => {
        const p = s.points.find((q) => q.x === xi);
        if (!p) { dots[i].setAttribute('visibility', 'hidden'); return; }
        dots[i].setAttribute('cx', X(p.x)); dots[i].setAttribute('cy', Y(p.y)); dots[i].setAttribute('visibility', 'visible');
        rows.push(`<div><i class="sw ${s.cls}"></i>${esc(s.name)} <b>${Math.round(p.y)}</b></div>`);
      });
      const level = [...lv].reverse().find((L) => L.x <= Math.max(1, xi));
      tip.innerHTML = `<div class="t-h">${xi === 0 ? 'Start' : 'After hand ' + xi}${level ? ' · ' + esc(level.label) : ''}</div>` + rows.join('');
      tip.hidden = false;
      // position in % of the chart so it stays correct at any text-size zoom
      const frac = X(xi) / W;
      if (frac > 0.6) { tip.style.left = ''; tip.style.right = (100 - frac * 100) + '%'; tip.style.margin = '0 12px 0 0'; }
      else { tip.style.right = ''; tip.style.left = frac * 100 + '%'; tip.style.margin = '0 0 0 12px'; }
      tip.style.top = '28px';
    };
    hit.addEventListener('pointermove', move);
    hit.addEventListener('pointerleave', () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); dots.forEach((d) => d.setAttribute('visibility', 'hidden')); });
  }

  // The same data as a table: one row per hand, one column per player.
  function renderTable(host, data) {
    const xs = Array.from(new Set(data.series.flatMap((s) => s.points.map((p) => p.x)))).sort((a, b) => a - b);
    const lv = data.levels || [];
    let h = '<table class="tbl"><thead><tr><th>Hand</th><th>Level</th>' + data.series.map((s) => `<th>${esc(s.name)}</th>`).join('') + '</tr></thead><tbody>';
    xs.forEach((x) => {
      const L = [...lv].reverse().find((q) => q.x <= Math.max(1, x));
      h += `<tr><td>${x === 0 ? 'start' : x}</td><td>${L ? esc(L.label) : ''}</td>` + data.series.map((s) => { const p = s.points.find((q) => q.x === x); return `<td>${p ? Math.round(p.y) : ''}</td>`; }).join('') + '</tr>';
    });
    host.innerHTML = h + '</tbody></table>';
  }
  // Escapes special characters before putting text into the page. Player names
  // are typed by people, so this stops a name from being read as HTML code.
  function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  SA.Chart = { render, renderTable, esc };
})(typeof window !== 'undefined' ? window : globalThis);
