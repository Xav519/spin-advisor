/* Cards, 7-card hand evaluator, 169 hand classes, ranges and range samplers.
 * Card encoding: int 0..51 = rank*4 + suit, rank 0..12 = 2..A, suit 0..3 = c,d,h,s. */
(function (g) {
  'use strict';
  const SA = (g.SA = g.SA || {});
  const RANKS = '23456789TJQKA';
  const SUITS = 'cdhs';
  const SUIT_SYM = { c: '♣', d: '♦', h: '♥', s: '♠' };

  function parseCard(v) {
    if (typeof v === 'number') return v >= 0 && v < 52 ? v : -1;
    if (!v) return -1;
    let s = String(v).trim();
    if (s.startsWith('10')) s = 'T' + s.slice(2);
    if (s.length < 2) return -1;
    const ri = RANKS.indexOf(s[0].toUpperCase());
    const si = SUITS.indexOf(s[s.length - 1].toLowerCase());
    return ri < 0 || si < 0 ? -1 : ri * 4 + si;
  }
  const cardStr = (c) => RANKS[c >> 2] + SUITS[c & 3];
  const parseCards = (arr) => (arr || []).map(parseCard).filter((c) => c >= 0);

  /* ---------- evaluator: returns an int, higher is better ---------- */
  const rc = new Int8Array(13), sc = new Int8Array(4), sm = new Int32Array(4);

  function straightHigh(mask) {
    const m = (mask << 1) | ((mask >> 12) & 1); // bit 0 = ace-low
    for (let h = 13; h >= 4; h--) if (((m >> (h - 4)) & 31) === 31) return h - 1;
    return -1;
  }
  function topRanks(mask, n) {
    let out = 0, k = 0;
    for (let r = 12; r >= 0 && k < n; r--) if ((mask >> r) & 1) { out = (out << 4) | r; k++; }
    while (k < n) { out <<= 4; k++; }
    return out;
  }
  function evalCards(cards, n) {
    if (n === undefined) n = cards.length;
    rc.fill(0); sc.fill(0); sm.fill(0);
    let mask = 0;
    for (let i = 0; i < n; i++) {
      const c = cards[i], r = c >> 2, s = c & 3;
      rc[r]++; sc[s]++; sm[s] |= 1 << r; mask |= 1 << r;
    }
    let fs = -1;
    for (let s = 0; s < 4; s++) if (sc[s] >= 5) fs = s;
    if (fs >= 0) { const sh = straightHigh(sm[fs]); if (sh >= 0) return (8 << 20) | (sh << 16); }
    let quad = -1, t1 = -1, t2 = -1, p1 = -1, p2 = -1;
    for (let r = 12; r >= 0; r--) {
      const k = rc[r];
      if (k === 4) quad = r;
      else if (k === 3) { if (t1 < 0) t1 = r; else if (t2 < 0) t2 = r; }
      else if (k === 2) { if (p1 < 0) p1 = r; else if (p2 < 0) p2 = r; }
    }
    if (quad >= 0) return (7 << 20) | (quad << 16) | (topRanks(mask & ~(1 << quad), 1) << 12);
    if (t1 >= 0 && (t2 >= 0 || p1 >= 0)) return (6 << 20) | (t1 << 16) | (Math.max(t2, p1) << 12);
    if (fs >= 0) return (5 << 20) | topRanks(sm[fs], 5);
    const sh = straightHigh(mask);
    if (sh >= 0) return (4 << 20) | (sh << 16);
    if (t1 >= 0) return (3 << 20) | (t1 << 16) | (topRanks(mask & ~(1 << t1), 2) << 8);
    if (p1 >= 0 && p2 >= 0) return (2 << 20) | (p1 << 16) | (p2 << 12) | (topRanks(mask & ~(1 << p1) & ~(1 << p2), 1) << 8);
    if (p1 >= 0) return (1 << 20) | (p1 << 16) | (topRanks(mask & ~(1 << p1), 3) << 4);
    return topRanks(mask, 5);
  }
  const CATEGORY = ['High card', 'Pair', 'Two pair', 'Trips', 'Straight', 'Flush', 'Full house', 'Quads', 'Straight flush'];
  const categoryOf = (score) => CATEGORY[score >> 20];

  /* ---------- 169 hand classes on a 13x13 grid ----------
   * id = hi*13+lo for suited (hi>lo), lo*13+hi for offsuit, r*13+r for pairs */
  function classId(c1, c2) {
    let r1 = c1 >> 2, r2 = c2 >> 2;
    const suited = (c1 & 3) === (c2 & 3);
    if (r1 < r2) { const t = r1; r1 = r2; r2 = t; }
    if (r1 === r2) return r1 * 14;
    return suited ? r1 * 13 + r2 : r2 * 13 + r1;
  }
  function classLabel(id) {
    const a = Math.floor(id / 13), b = id % 13;
    if (a === b) return RANKS[a] + RANKS[a];
    return a > b ? RANKS[a] + RANKS[b] + 's' : RANKS[b] + RANKS[a] + 'o';
  }
  function classCombos(id) {
    const a = Math.floor(id / 13), b = id % 13;
    return a === b ? 6 : a > b ? 4 : 12;
  }
  const ALL_COMBOS = []; // [c1, c2, classId]
  for (let a = 0; a < 52; a++) for (let b = a + 1; b < 52; b++) ALL_COMBOS.push([a, b, classId(a, b)]);
  const COMBOS_BY_CLASS = Array.from({ length: 169 }, () => []);
  ALL_COMBOS.forEach((c) => COMBOS_BY_CLASS[c[2]].push(c));

  /* ---------- ranges: Float32Array(169) of weights 0..1 ---------- */
  function rankingOrder() {
    return (SA.DATA && SA.DATA.ranking) || Array.from({ length: 169 }, (_, i) => i);
  }
  /* top pct (0..1) of all 1326 combos by preflop ranking; last class partially weighted */
  function topRange(pct) {
    const r = new Float32Array(169);
    let need = Math.max(0, Math.min(1, pct)) * 1326;
    for (const id of rankingOrder()) {
      if (need <= 0) break;
      const n = classCombos(id);
      r[id] = Math.min(1, need / n);
      need -= n;
    }
    return r;
  }
  /* percentile of a class in the ranking: share of combos ranked at or above it (0..1) */
  let pctCache = null;
  function classPercentile(id) {
    if (!pctCache) {
      pctCache = new Float32Array(169);
      let acc = 0;
      for (const cid of rankingOrder()) { acc += classCombos(cid); pctCache[cid] = acc / 1326; }
    }
    return pctCache[id];
  }
  function resetCaches() { pctCache = null; }
  function rangeFromBits(bits) {
    const r = new Float32Array(169);
    for (let i = 0; i < 169; i++) r[i] = bits[i] === '1' ? 1 : 0;
    return r;
  }
  function rangeShare(range) {
    let s = 0;
    for (let i = 0; i < 169; i++) s += range[i] * classCombos(i);
    return s / 1326;
  }

  /* Weighted sampler over the combos of a range, excluding dead cards. */
  function makeSampler(range, dead) {
    const c1 = [], c2 = [], cum = [];
    let tot = 0;
    for (let id = 0; id < 169; id++) {
      const w = range[id];
      if (w <= 0) continue;
      for (const cb of COMBOS_BY_CLASS[id]) {
        if (dead && (dead[cb[0]] || dead[cb[1]])) continue;
        tot += w; c1.push(cb[0]); c2.push(cb[1]); cum.push(tot);
      }
    }
    const n = cum.length;
    return {
      size: n, total: tot,
      sample(out) {
        const x = Math.random() * tot;
        let lo = 0, hi = n - 1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < x) lo = mid + 1; else hi = mid; }
        out[0] = c1[lo]; out[1] = c2[lo];
        return out;
      },
      combos() { const a = []; for (let i = 0; i < n; i++) a.push([c1[i], c2[i], i ? cum[i] - cum[i - 1] : cum[0]]); return a; },
    };
  }
  /* Build a sampler from an explicit weighted combo list [[c1,c2,w],...] */
  function samplerFromCombos(list) {
    const c1 = [], c2 = [], cum = [];
    let tot = 0;
    for (const [a, b, w] of list) { if (w <= 0) continue; tot += w; c1.push(a); c2.push(b); cum.push(tot); }
    const n = cum.length;
    return {
      size: n, total: tot,
      sample(out) {
        const x = Math.random() * tot;
        let lo = 0, hi = n - 1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < x) lo = mid + 1; else hi = mid; }
        out[0] = c1[lo]; out[1] = c2[lo];
        return out;
      },
    };
  }

  Object.assign(SA, {
    RANKS, SUITS, SUIT_SYM, parseCard, parseCards, cardStr, evalCards, categoryOf, straightHigh,
    classId, classLabel, classCombos, ALL_COMBOS, COMBOS_BY_CLASS,
    topRange, classPercentile, resetCaches, rangeFromBits, rangeShare, makeSampler, samplerFromCombos,
  });
})(typeof window !== 'undefined' ? window : globalThis);
