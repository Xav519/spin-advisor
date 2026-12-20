/* Opponent range model: Nash push/call widths (from js/data.js) adjusted by observed tendencies. */
(function (g) {
  'use strict';
  const SA = (g.SA = g.SA || {});

  function lookup(arr, S) {
    const st = SA.DATA.stacks;
    if (!(S > 0)) S = 1;
    if (S <= st[0]) return arr[0];
    const last = st.length - 1;
    if (S >= st[last]) return arr[last] * Math.pow(st[last] / S, 0.7); // gentle extrapolation past 25 BB
    let i = 1;
    while (st[i] < S) i++;
    const t = (S - st[i - 1]) / (st[i] - st[i - 1]);
    return arr[i - 1] + t * (arr[i] - arr[i - 1]);
  }
  function nearestIdx(S) {
    const st = SA.DATA.stacks;
    let best = 0;
    st.forEach((v, i) => { if (Math.abs(v - S) < Math.abs(st[best] - S)) best = i; });
    return best;
  }
  /* key: hu.sbPush | hu.bbCall | three.btnPush | three.sbCall | three.bbCall | three.bbOver */
  function nash(key, S) {
    const [grp, k] = key.split('.');
    return lookup(SA.DATA[grp][k], S);
  }
  function nashRange(key, S) {
    const [grp, k] = key.split('.');
    return SA.rangeFromBits(SA.DATA[grp][k + 'Bits'][nearestIdx(Math.min(S, 25))]);
  }
  /* Is a class inside the Nash range at stack S? */
  function inNash(key, S, cls) {
    const [grp, k] = key.split('.');
    return SA.DATA[grp][k + 'Bits'][nearestIdx(Math.min(S, 25))][cls] === '1';
  }
  /* Calling width when facing an all-in given pot odds r = callAmount / finalPot.
   * Maps r onto the heads-up BB-vs-SB equilibrium at the equivalent stack S' = 1/(1-2r). */
  function callWidthForOdds(r) {
    if (r <= 0.05) return 1;
    const S = r >= 0.49 ? 50 : 1 / (1 - 2 * r);
    return nash('hu.bbCall', S);
  }
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

  /* Positions for the current hand. Returns {btn, sb, bb, labels[]} */
  function positions(st) {
    const n = st.seats.length;
    const alive = (j) => !st.seats[j].out;
    const next = (i) => { for (let k = 1; k <= n; k++) { const j = (i + k) % n; if (alive(j)) return j; } return -1; };
    let btn = st.buttonSeat;
    if (btn == null || btn < 0 || !alive(btn)) btn = next(btn == null ? n - 1 : btn);
    const active = st.seats.filter((s) => !s.out).length;
    const labels = st.seats.map(() => 'OUT');
    if (active === 2) {
      const bb = next(btn);
      labels[btn] = 'BTN/SB'; labels[bb] = 'BB';
      return { btn, sb: btn, bb, labels, active };
    }
    const sb = next(btn), bb = next(sb);
    labels[btn] = 'BTN'; labels[sb] = 'SB'; labels[bb] = 'BB';
    return { btn, sb, bb, labels, active };
  }

  /* Default opening width (non-all-in raise) by position */
  function openWidth(pos, stats) {
    let w = pos === 'BTN' ? 0.42 : 0.5;
    if (stats && stats.hands >= 8) w = clamp((w * 8 + stats.pfrPct * stats.hands) / (8 + stats.hands), 0.08, 0.9);
    return w;
  }
  function limpWidth(pos, stats) {
    let w = pos === 'BTN' ? 0.5 : 0.7;
    if (stats && stats.hands >= 8) w = clamp((w * 8 + stats.vpipPct * stats.hands) / (8 + stats.hands), 0.15, 1);
    return w;
  }

  SA.Model = { nash, nashRange, inNash, callWidthForOdds, positions, openWidth, limpWidth, clamp };
})(typeof window !== 'undefined' ? window : globalThis);
