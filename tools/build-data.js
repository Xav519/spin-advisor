// ============================================================================
// FILE: tools/build-data.js  (precomputes the tables in js/data.js)
//
// WHAT THIS FILE IS FOR
// Some poker maths is far too slow to do while you play, but never changes.
// This script does it once, offline, and saves the results into js/data.js:
//   1. how often each of the 169 starting-hand kinds beats each other kind
//      when all-in before the flop (a 169 x 169 table);
//   2. the ranking of all 169 kinds from strongest to weakest;
//   3. the Nash all-in and calling ranges for every stack depth from 1 to
//      25 big blinds, heads-up and 3-handed.
//
// HOW TO RUN IT
//   node tools/build-data.js 2000
// The number is how many random deals are used per pair of hand kinds (more is
// more precise but slower; 2000 takes about 30 seconds). You only need it if
// you want to change or check how the tables are built.
//
// WHY RESULTS ARE REPEATABLE
// It uses a seeded random number generator, so running it twice with the same
// settings gives exactly the same tables. That makes the data verifiable.
// ============================================================================

/* Offline generator for js/data.js
 *   node tools/build-data.js [samplesPerMatchup=2000]
 * 1. 169x169 preflop all-in equity matrix (Monte Carlo, seeded)
 * 2. Hand ranking by equity vs a random hand
 * 3. Chip-EV push/fold equilibria by fictitious play, stacks 1..25 BB, blinds 0.5/1, no ante:
 *    - heads-up (SB push / BB call) -- also used 3-handed once the BTN folds
 *    - 3-handed: BTN push, SB call vs BTN, BB call vs BTN, BB overcall vs BTN+SB
 *    3-way pot equities use a pairwise approximation (see HOW-IT-WORKS.md, section 10). */
'use strict';
const path = require('path');
const fs = require('fs');
require(path.join(__dirname, '..', 'js', 'cards.js'));
const SA = globalThis.SA;

// A small seeded random number generator ("mulberry32"). Unlike Math.random,
// the same seed always gives the same sequence, so the output is reproducible.
const SAMPLES = Number(process.argv[2]) || 2000;
let seed = 0x9e3779b9;
function rnd() { // mulberry32
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const N = 169;
const combos = SA.COMBOS_BY_CLASS;
const CC = (id) => SA.classCombos(id);

// STEP 1: for every pair of hand kinds, deal random boards many times and
// record how often the first kind wins (ties count half). Each pair is done once
// and mirrored, since if A wins 60% against B, B wins 40% against A.
/* ---- 1. equity matrix ---- */
console.time('matrix');
const EQ = Array.from({ length: N }, () => new Float64Array(N));
const used = new Uint8Array(52);
const b7a = new Int32Array(7), b7b = new Int32Array(7);
for (let i = 0; i < N; i++) {
  EQ[i][i] = 0.5;
  for (let j = i + 1; j < N; j++) {
    let wins = 0, n = 0;
    const ci = combos[i], cj = combos[j];
    while (n < SAMPLES) {
      const a = ci[(rnd() * ci.length) | 0], b = cj[(rnd() * cj.length) | 0];
      if (a[0] === b[0] || a[0] === b[1] || a[1] === b[0] || a[1] === b[1]) continue;
      used.fill(0); used[a[0]] = used[a[1]] = used[b[0]] = used[b[1]] = 1;
      b7a[0] = a[0]; b7a[1] = a[1]; b7b[0] = b[0]; b7b[1] = b[1];
      for (let k = 2; k < 7;) {
        const c = (rnd() * 52) | 0;
        if (used[c]) continue;
        used[c] = 1; b7a[k] = b7b[k] = c; k++;
      }
      const sa = SA.evalCards(b7a, 7), sb = SA.evalCards(b7b, 7);
      wins += sa > sb ? 1 : sa === sb ? 0.5 : 0;
      n++;
    }
    EQ[i][j] = wins / n; EQ[j][i] = 1 - wins / n;
  }
}
console.timeEnd('matrix');

// Card removal: if you hold an ace, an opponent is less likely to hold one.
// This table counts how many of an opponent's combinations are still possible
// given your hand, so the averages below weigh each matchup correctly.
/* card-removal: average number of combos of v compatible with a combo of h */
const COMPAT = Array.from({ length: N }, () => new Float64Array(N));
for (let h = 0; h < N; h++) for (let v = 0; v < N; v++) {
  let s = 0;
  for (const a of combos[h]) for (const b of combos[v])
    if (a[0] !== b[0] && a[0] !== b[1] && a[1] !== b[0] && a[1] !== b[1]) s++;
  COMPAT[h][v] = s / combos[h].length;
}

// STEP 2: each hand kind's average equity against a random hand. Sorting by
// it gives the strength order behind every "top X%" range in the app.
/* ---- 2. ranking ---- */
const eqRandom = new Float64Array(N);
for (let h = 0; h < N; h++) {
  let s = 0, w = 0;
  for (let v = 0; v < N; v++) { s += COMPAT[h][v] * EQ[h][v]; w += COMPAT[h][v]; }
  eqRandom[h] = s / w;
}
const ranking = Array.from({ length: N }, (_, i) => i).sort((a, b) => eqRandom[b] - eqRandom[a]);

/* helpers over weighted ranges */
// Equity of hand kind h against a range R, and how much of R is possible given h's cards.
function vsRange(h, R) { // [equity of h vs R, compatible weight]
  let s = 0, w = 0;
  for (let v = 0; v < N; v++) { const x = R[v] * COMPAT[h][v]; if (x) { s += x * EQ[h][v]; w += x; } }
  return [w ? s / w : 0.5, w];
}
function totalW(h) { let w = 0; for (let v = 0; v < N; v++) w += COMPAT[h][v]; return w; }
const TOT = Array.from({ length: N }, (_, h) => totalW(h));
// The chance that an opponent with range R holds a hand in it, given our cards (used as a calling chance).
function probIn(h, R) { return vsRange(h, R)[1] / TOT[h]; }
// Average equity of one whole range against another.
function rangeVsRange(X, Y) {
  let s = 0, w = 0;
  for (let x = 0; x < N; x++) { if (!X[x]) continue; for (let y = 0; y < N; y++) { const k = X[x] * Y[y] * COMPAT[x][y]; if (k) { s += k * EQ[x][y]; w += k; } } }
  return w ? s / w : 0.5;
}
/* 3-way equity of h vs ranges X,Y from pairwise equities a=eq(h,X), b=eq(h,Y), xy=eq(X,Y) */
// Three-way all-in equity estimated from the three two-way equities. An exact
// three-way table would be enormous, so this approximation is used for the
// 3-handed Nash tables. It's documented as a known limitation.
function eq3(a, b, xy) {
  const ph = a * b, px = (1 - a) * xy, py = (1 - b) * (1 - xy);
  return ph / (ph + px + py);
}
const share = (R) => { let s = 0; for (let i = 0; i < N; i++) s += R[i] * CC(i); return s / 1326; };
const bits = (R) => Array.from(R, (x) => (x >= 0.5 ? '1' : '0')).join('');
// Updates a running average strategy with the newest best response. Averaging
// over rounds is the key step of fictitious play: it settles down instead of
// jumping back and forth between extremes.
const avgIn = (avg, br, t) => { for (let i = 0; i < N; i++) avg[i] = (avg[i] * t + br[i]) / (t + 1); };

// Stack depths to solve: every half big blind up to 10 BB (where it matters most), then every big blind up to 25.
const STACKS = [];
for (let s = 1; s <= 10; s += 0.5) STACKS.push(s);
for (let s = 11; s <= 25; s++) STACKS.push(s);
const ITERS = 300;

// STEP 3a, HEADS-UP NASH BY FICTITIOUS PLAY. Start with guesses for the small
// blind's all-in range (P) and the big blind's calling range (C). Then, 300
// times: find each player's best answer to the other's average strategy, and
// add it to their average. The averages converge to the Nash equilibrium,
// where neither player can do better by changing.
/* ---- 3a. heads-up ---- */
console.time('hu');
const HU = { sbPush: [], bbCall: [], sbPushBits: [], bbCallBits: [] };
for (const S of STACKS) {
  const P = new Float64Array(N).fill(1), C = new Float64Array(N).fill(0.5);
  for (let t = 1; t <= ITERS; t++) {
    const brC = new Float64Array(N), brP = new Float64Array(N);
    // Big blind's best answer: call if winning the pot (2S) often enough beats
    // folding (keeping S - 1, having already posted 1 big blind).
    for (let h = 0; h < N; h++) brC[h] = vsRange(h, P)[0] * 2 * S > S - 1 ? 1 : 0;
    for (let h = 0; h < N; h++) {
      const pc = probIn(h, C), e = vsRange(h, C)[0];
      // Small blind's best answer: go all-in if (win the blinds when the big blind
      // folds) + (win the showdown when called) beats folding (keeping S - 0.5).
      brP[h] = (1 - pc) * (S + 1) + pc * e * 2 * S > S - 0.5 ? 1 : 0;
    }
    avgIn(C, brC, t); avgIn(P, brP, t);
  }
  HU.sbPush.push(+share(P.map((x) => +(x >= 0.5))).toFixed(4));
  HU.bbCall.push(+share(C.map((x) => +(x >= 0.5))).toFixed(4));
  HU.sbPushBits.push(bits(P)); HU.bbCallBits.push(bits(C));
}
console.timeEnd('hu');

// STEP 3b, THE SAME FOR THREE PLAYERS: the button's all-in range, the small
// blind's calling range, the big blind's calling range when the small blind
// folded, and the big blind's range when both others are already in.
/* ---- 3b. 3-handed, equal stacks S, chip EV ---- */
console.time('3h');
const T3 = { btnPush: [], sbCall: [], bbCall: [], bbOver: [], btnPushBits: [], sbCallBits: [], bbCallBits: [], bbOverBits: [] };
for (const S of STACKS) {
  const B = new Float64Array(N).fill(0.6), Sc = new Float64Array(N).fill(0.3), C1 = new Float64Array(N).fill(0.3), C2 = new Float64Array(N).fill(0.15);
  for (let t = 1; t <= ITERS; t++) {
    const bS = rangeVsRange(B, Sc), bC2 = rangeVsRange(B, C2), sC2 = rangeVsRange(Sc, C2);
    const brB = new Float64Array(N), brS = new Float64Array(N), br1 = new Float64Array(N), br2 = new Float64Array(N);
    for (let h = 0; h < N; h++) {
      // BTN
      const ps = probIn(h, Sc), pb1 = probIn(h, C1), pb2 = probIn(h, C2);
      const eS = vsRange(h, Sc)[0], e1 = vsRange(h, C1)[0], e2 = vsRange(h, C2)[0];
      const evPush = (1 - ps) * (1 - pb1) * (S + 1.5) + (1 - ps) * pb1 * e1 * (2 * S + 0.5)
        + ps * (1 - pb2) * eS * (2 * S + 1) + ps * pb2 * eq3(eS, e2, sC2) * 3 * S;
      brB[h] = evPush > S ? 1 : 0;
      // SB facing BTN push
      const eB = vsRange(h, B)[0];
      const evSc = (1 - pb2) * eB * (2 * S + 1) + pb2 * eq3(eB, e2, 1 - bC2) * 3 * S;
      brS[h] = evSc > S - 0.5 ? 1 : 0;
      // BB facing BTN push, SB folded
      br1[h] = eB * (2 * S + 0.5) > S - 1 ? 1 : 0;
      // BB facing BTN push + SB call
      br2[h] = eq3(eB, eS, bS) * 3 * S > S - 1 ? 1 : 0;
    }
    avgIn(B, brB, t); avgIn(Sc, brS, t); avgIn(C1, br1, t); avgIn(C2, br2, t);
  }
  const fin = (R) => R.map((x) => +(x >= 0.5));
  T3.btnPush.push(+share(fin(B)).toFixed(4)); T3.sbCall.push(+share(fin(Sc)).toFixed(4));
  T3.bbCall.push(+share(fin(C1)).toFixed(4)); T3.bbOver.push(+share(fin(C2)).toFixed(4));
  T3.btnPushBits.push(bits(B)); T3.sbCallBits.push(bits(Sc)); T3.bbCallBits.push(bits(C1)); T3.bbOverBits.push(bits(C2));
}
console.timeEnd('3h');

// Everything that goes into js/data.js.
const out = {
  generated: new Date().toISOString().slice(0, 10),
  samplesPerMatchup: SAMPLES,
  ranking,
  eqVsRandom: Array.from(eqRandom, (x) => +x.toFixed(4)),
  stacks: STACKS,
  hu: HU,
  three: T3,
};
// Write js/data.js as one compact line. Note: this replaces the whole file,
// including the explanation added at its top.
const js = '/* GENERATED by tools/build-data.js -- do not edit by hand */\n'
  + "(function (g) { 'use strict'; (g.SA = g.SA || {}).DATA = " + JSON.stringify(out) + '; })(typeof window !== \'undefined\' ? window : globalThis);\n';
fs.writeFileSync(path.join(__dirname, '..', 'js', 'data.js'), js);
console.log('wrote js/data.js');
// Print a short summary so the results can be checked against published charts.
const lbl = (i) => SA.classLabel(i);
console.log('top 10:', ranking.slice(0, 10).map(lbl).join(' '), ' bottom:', ranking.slice(-5).map(lbl).join(' '));
for (const s of [3, 5, 8, 10, 15, 20, 25]) {
  const k = STACKS.indexOf(s);
  console.log(`${s}BB  HU push ${(HU.sbPush[k] * 100).toFixed(0)}% call ${(HU.bbCall[k] * 100).toFixed(0)}% | 3h BTN push ${(T3.btnPush[k] * 100).toFixed(0)}% SBcall ${(T3.sbCall[k] * 100).toFixed(0)}% BBcall ${(T3.bbCall[k] * 100).toFixed(0)}% BBover ${(T3.bbOver[k] * 100).toFixed(0)}%`);
}
