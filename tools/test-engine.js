/* Engine smoke tests: node tools/test-engine.js */
'use strict';
const path = require('path');
for (const f of ['cards', 'data', 'equity', 'table', 'model', 'tracker', 'advisor']) require(path.join(__dirname, '..', 'js', f + '.js'));
const SA = globalThis.SA;
SA.resetCaches();
let fails = 0;
const check = (name, cond, info) => { console.log((cond ? 'ok   ' : 'FAIL ') + name + (info ? '  -> ' + info : '')); if (!cond) fails++; };

// equity sanity
const AA = SA.parseCards(['As', 'Ah']), KK = SA.parseCards(['Ks', 'Kh']);
const e1 = SA.equity(AA, [], [{ hand: KK }], 20000).eq;
check('AA vs KK ~82%', Math.abs(e1 - 0.82) < 0.015, (e1 * 100).toFixed(1));
const rnd = SA.makeSampler(SA.topRange(1), null);
const e2 = SA.equity(SA.parseCards(['7d', '2c']), [], [{ sampler: rnd }], 20000).eq;
check('72o vs random ~35%', Math.abs(e2 - 0.35) < 0.02, (e2 * 100).toFixed(1));

// settle with side pot: A all-in 100, B and C 300; C best, A second
const w = SA.settle([100, 300, 300], [true, true, true], [5, 1, 9]);
check('side pot all to C', w[2] === 700 && w[0] === 0, JSON.stringify(w));
const w2 = SA.settle([100, 300, 300], [true, true, true], [9, 1, 5]);
check('A wins main 300, C side 400', w2[0] === 300 && w2[2] === 400, JSON.stringify(w2));
const ic = SA.icm([500, 500, 500], [0.8, 0.1, 0.1]);
check('ICM symmetric', Math.abs(ic[0] - 1 / 3) < 1e-9);
const ic2 = SA.icm([1000, 500, 0], [0.8, 0.1, 0.1]);
check('ICM busted gets 3rd', Math.abs(ic2[2] - 0.1) < 1e-9 && Math.abs(ic2[0] - (0.1 + 0.7 * 2 / 3)) < 1e-9, ic2.map((x) => x.toFixed(3)).join(','));

// Build spots with the Table engine
function spot(opts) {
  const t = new SA.Table({ players: opts.stacks.map((s, i) => ({ name: ['Hero', 'Ann', 'Bob'][i], stack: s })), button: opts.button, sb: opts.sb || 10, bb: opts.bb || 20 });
  t.startHand();
  for (const [seat, a, to] of opts.actions || []) t.act(seat, a, to);
  const snap = t.snapshot({ heroSeat: 0, heroCards: opts.hero, board: opts.board || [] });
  return SA.normalizeState(snap);
}
const ctx = { mode: 'chip', tracker: new SA.Tracker() };
function rec(o, c) { const st = spot(o); const r = SA.Advisor.recommend(st, c || ctx); return r; }

// hero on BTN (seat 0 button, 3 handed), 10 BB
let r = rec({ stacks: [200, 200, 200], button: 0, hero: ['As', 'Ts'] });
check('BTN 10BB ATs push', r.action === 'PUSH', r.label + ' | ' + r.rationale + ` (${r.ms}ms)`);
r = rec({ stacks: [200, 200, 200], button: 0, hero: ['7d', '2c'] });
check('BTN 10BB 72o fold', r.action === 'FOLD', r.label + ' | ' + r.rationale);
// hero SB vs BB (button seat 2 -> seat 0 SB), BTN folded, 8 BB
r = rec({ stacks: [160, 160, 160], button: 2, hero: ['Kd', '6c'], actions: [[2, 'fold']] });
check('SB 8BB K6o push vs BB', r.action === 'PUSH', r.label + ' | ' + r.rationale);
// hero BB facing BTN shove 10BB with A5o -> HU-ish call?  BTN=seat1, SB=seat2, BB=seat0
r = rec({ stacks: [200, 200, 200], button: 1, hero: ['Qs', 'Qh'], actions: [[1, 'allin'], [2, 'fold']] });
check('BB QQ calls BTN shove', r.category === 'allin', r.label + ' | ' + r.rationale);
r = rec({ stacks: [200, 200, 200], button: 1, hero: ['9s', '4h'], actions: [[1, 'allin'], [2, 'fold']] });
check('BB 94o folds to BTN shove', r.action === 'FOLD', r.label + ' | ' + r.rationale);
// facing shove + call (overcall spot) with AJo -> should usually fold
r = rec({ stacks: [200, 200, 200], button: 1, hero: ['Kd', 'Tc'], actions: [[1, 'allin'], [2, 'call']] });
check('BB KTo vs shove+call folds', r.action === 'FOLD', r.label + ' | ' + r.rationale);
r = rec({ stacks: [200, 200, 200], button: 1, hero: ['Ad', 'Jc'], actions: [[1, 'allin'], [2, 'call']] });
console.log('      BB AJo vs shove+call (borderline, Nash overcall ~11%):', r.label, '|', r.rationale);
r = rec({ stacks: [200, 200, 200], button: 1, hero: ['Kd', 'Kc'], actions: [[1, 'allin'], [2, 'call']] });
check('BB KK vs shove+call calls', r.category === 'allin', r.label + ' | ' + r.rationale);
// deep 25BB BTN open
r = rec({ stacks: [500, 500, 500], button: 0, hero: ['Kh', '9h'] });
check('BTN 25BB K9s raise', r.category === 'raise', r.label + ' | ' + r.rationale);
// HU: hero BTN/SB, 2 players, 6 BB with Q4o (Nash push)
r = rec({ stacks: [120, 0, 1380], button: 0, hero: ['Qd', '4c'] });
check('HU SB 6BB Q4o push', r.action === 'PUSH', r.label + ' | ' + r.rationale);
// ICM mode, BB facing shove with medium hand, bubble-like
const icm = { mode: 'icm', payouts: [0.6, 0.2, 0.2], tracker: new SA.Tracker() };
r = rec({ stacks: [400, 800, 300], button: 1, hero: ['As', '9d'], actions: [[1, 'allin'], [2, 'fold']] }, icm);
check('ICM BB A9o vs big-stack shove produces decision', ['CALL', 'FOLD'].includes(r.action), r.label + ' | ' + r.rationale);
const rc = rec({ stacks: [400, 800, 300], button: 1, hero: ['As', '9d'], actions: [[1, 'allin'], [2, 'fold']] });
console.log('      chip-EV same spot:', rc.label, '|', rc.rationale);

// postflop: hero BB checks, flop, hero top pair facing bet
r = rec({ stacks: [500, 500, 500], button: 1, hero: ['Ah', 'Kd'], board: ['Ks', '7c', '2d'],
  actions: [[1, 'raise', 40], [2, 'fold'], [0, 'call'], [0, 'check'], [1, 'raise', 30]] });
check('Flop TPTK facing c-bet: call or raise', ['CALL', 'RAISE', 'PUSH'].includes(r.action), r.label + ' | ' + r.rationale);
r = rec({ stacks: [500, 500, 500], button: 1, hero: ['8h', '3d'], board: ['Ks', 'Qc', '2d'],
  actions: [[1, 'raise', 40], [2, 'fold'], [0, 'call'], [0, 'check'], [1, 'raise', 60]] });
check('Flop air facing bet: fold', r.action === 'FOLD', r.label + ' | ' + r.rationale);
r = rec({ stacks: [500, 500, 500], button: 1, hero: ['9h', '9d'], board: ['9s', '5c', '2d'],
  actions: [[1, 'raise', 40], [2, 'fold'], [0, 'call']] });
check('Flop set first to act: bet', r.category === 'raise' || r.category === 'allin', r.label + ' | ' + r.rationale);

// tracker
const tr = new SA.Tracker();
const hand = { seats: [{ name: 'Hero', start: 300 }, { name: 'Ann', start: 300 }, { name: 'Bob', start: 300 }], buttonSeat: 1, sb: 15, bb: 30,
  actions: [{ seat: 2, action: 'post', to: 15, street: 'preflop' }, { seat: 0, action: 'post', to: 30, street: 'preflop' }, { seat: 1, action: 'allin', to: 300, street: 'preflop' }, { seat: 2, action: 'fold', street: 'preflop' }, { seat: 0, action: 'call', to: 300, street: 'preflop' }] };
tr.processHand(hand);
const sAnn = tr.stats('Ann'), sHero = tr.stats('Hero'), sBob = tr.stats('Bob');
check('tracker Ann shove counted', sAnn.shoves === 1 && sAnn.vpip === 1 && sAnn.pfr === 1, JSON.stringify(sAnn));
check('tracker Bob faced shove & folded', sBob.facedShove === 1 && sBob.calledShove === 0);
check('tracker Hero called shove', sHero.facedShove === 1 && sHero.calledShove === 1);

// timing
let t = Date.now();
for (let i = 0; i < 5; i++) rec({ stacks: [200, 300, 250], button: 0, hero: ['Jh', 'Td'] });
console.log('avg BTN shove decision ms:', (Date.now() - t) / 5);
t = Date.now();
for (let i = 0; i < 5; i++) rec({ stacks: [400, 800, 300], button: 1, hero: ['As', '9d'], actions: [[1, 'allin'], [2, 'fold']] }, icm);
console.log('avg ICM call decision ms:', (Date.now() - t) / 5);
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exitCode = fails ? 1 : 0;
