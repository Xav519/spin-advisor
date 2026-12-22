// ============================================================================
// FILE: tools/advice-benchmark.js  (how much does the advice help a player?)
//
// WHAT THIS FILE IS FOR
// Answers the main question: if a typical weak player used Spin Advisor, how
// much would it help? It simulates three weak players. Each one plays exactly
// the same matches (same cards, same opponents) five times: following the
// engine's advice 0%, 25%, 50%, 75% and 100% of the time. 0% is "without the
// program". It then reports the win rate and big blinds (BB) per hand at each
// level, and the gain over 0% with a 95% range.
//
// HOW TO RUN IT (free, local, no internet, no API key)
//   node tools/advice-benchmark.js                  10,000 matches per case
//   node tools/advice-benchmark.js --matches 1500   a quicker run
// Other options: --iters 1500 (simulations per engine decision), --seed 1,
// --workers N, --players folder,caller,beginner, --groups weak,nash.
// Results are saved to docs/advice-benchmark-results.md.
//
// THE THREE SIMULATED WEAK PLAYERS (rules fixed before the first run, never
// tuned afterwards to change the result):
//   folder   (folds too much)
//            Before the flop: goes all-in with only half of the Nash all-in
//            range, and calls an all-in with only 35% of the Nash calling range.
//            After the flop: bets only with a strong hand (two pair or better);
//            facing a bet, calls with a strong hand and folds everything else.
//   caller   (calls too much)
//            Before the flop: goes all-in with the normal Nash range, but calls
//            an all-in with a range three times wider than Nash.
//            After the flop: bets a strong hand, never bluffs; facing a bet,
//            calls with a pair or better, and calls half the time with nothing.
//   beginner (plays by hand strength only, ignores stack sizes and odds)
//            Before the flop, the same fixed rules at every blind level:
//            raises to 3 BB with the top 15% of hands, calls any bet that isn't
//            an all-in with the top 40%, calls an all-in with the top 20%
//            whatever the price, and folds the rest (checks when free).
//            After the flop: bets or raises with a strong hand, checks or calls
//            any bet with a pair, checks or folds with nothing.
//
// THE OPPONENT GROUPS
//   weak : one tight bot (folds too much) and one loose bot (calls too much)
//   nash : two Nash bots (the app's all-in charts)
// The bots are the same as in tools/benchmark.js (see tools/sim-core.js).
//
// FOLLOWING THE ADVICE p% OF THE TIME
// Before each decision, a seeded coin decides whether the player follows the
// engine or plays their own way. The coin for a given decision is the same at
// every level, so a decision followed at 25% is also followed at 50%, 75% and
// 100%. That keeps the five versions of each match as comparable as possible.
//
// WHY THE 95% RANGES ARE "PAIRED"
// All five levels play the same deal sets, so the gain over 0% is measured
// deal set by deal set. Most of the luck of the cards cancels out, which makes
// the range on the gain much narrower than the ranges on each win rate.
// ============================================================================
'use strict';
const os = require('os');
const fs = require('fs');
const path = require('path');
const { Worker, isMainThread, parentPort } = require('worker_threads');

const LEVELS = [0, 0.25, 0.5, 0.75, 1];
const PLAYERS = {
  folder: 'Folds too much',
  caller: 'Calls too much',
  beginner: 'Beginner (hand strength only)',
};
const GROUPS = {
  weak: { label: 'Weak bots (one tight, one loose)', bots: ['tight', 'loose'] },
  nash: { label: 'Nash bots', bots: ['nash', 'nash'] },
};
const FEE_BREAK_EVEN = 1 / (3 * 0.93); // 35.8%: win rate needed to cover a 7% fee

/* ---------------- the weak players' own decisions ---------------- */
function makeWeakPlayers(C) {
  const SA = C.SA;
  // Before-the-flop push/fold widths for the folder and the caller, as
  // multiples of the Nash ranges (used by sim-core's push/fold logic).
  C.STYLES.folder = { push: 0.5, call: 0.35 };
  C.STYLES.caller = { push: 1, call: 3 };

  function beginnerPreflop(t, seat, hole) {
    const L = t.legal(seat), bb = t.bb, me = t.seats[seat];
    const pct = SA.classPercentile(SA.classId(hole[0], hole[1])); // 0.15 = top 15% of hands
    const clampTo = (x) => Math.max(L.minRaiseTo, Math.min(L.maxRaiseTo, Math.round(x)));
    const facingAllIn = L.toCall > 0 && (t.seats.some((s, j) => j !== seat && s.allIn && s.bet > me.bet) || L.toCall >= me.stack);
    if (facingAllIn) return pct <= 0.20 ? ['call'] : ['fold'];
    const raised = t.currentBet > bb;
    if (pct <= 0.15) return L.canRaise ? ['raise', clampTo(raised ? 3 * t.currentBet : 3 * bb)] : [L.toCall ? 'call' : 'check'];
    if (pct <= 0.40) return [L.toCall ? 'call' : 'check'];
    return [L.toCall ? 'fold' : 'check'];
  }

  function postflop(style, t, seat, hole, board, r) {
    const L = t.legal(seat), pot = t.pot();
    const str = C.postflopStrength(hole, board);
    const clampTo = (x) => Math.max(L.minRaiseTo, Math.min(L.maxRaiseTo, Math.round(x)));
    const bet = (x) => (L.canRaise ? ['raise', clampTo(x)] : [L.toCall ? 'call' : 'check']);
    if (L.toCall === 0) return str === 'strong' ? bet(pot * (style === 'beginner' ? 0.75 : 0.67)) : ['check'];
    if (style === 'folder') return str === 'strong' ? ['call'] : ['fold'];
    if (style === 'caller') return str !== 'weak' || r() < 0.5 ? ['call'] : ['fold'];
    // beginner
    if (str === 'strong') return bet(3 * t.currentBet);
    return str === 'medium' ? ['call'] : ['fold'];
  }

  return function weakAction(style, t, seat, hole, board, r) {
    if (t.street !== 'preflop') return postflop(style, t, seat, hole, board, r);
    if (style === 'beginner') return beginnerPreflop(t, seat, hole);
    return C.botAction(t, seat, hole, board, style, r); // push/fold with the widths set above
  };
}

/* ---------------- worker: plays one block of deal sets at all five levels ---------------- */
if (!isMainThread) {
  const C = require('./sim-core.js');
  const weakAction = makeWeakPlayers(C);
  parentPort.on('message', (job) => {
    const bots = GROUPS[job.group].bots.map((kind, i) => ({ name: `Bot ${'AB'[i]} (${kind})`, kind }));
    const out = []; // one entry per level: per-deal-set wins, BB and hands
    for (const p of LEVELS) {
      // A fresh opponent tracker for each block and level (30 matches, like
      // one long session), so every level starts from the same knowledge.
      const tracker = new C.SA.Tracker();
      const ctx = { mode: 'chip', tracker, pushFoldBB: C.DEFAULTS.pushFoldBB, iterations: job.iters };
      const counters = { decisions: 0, noAnswer: 0 };
      let followed = 0, total = 0;
      const sets = [];
      for (let d = job.from; d < job.to; d++) {
        const set = { w: 0, bbSum: 0, hands: 0 };
        for (let rot = 0; rot < 3; rot++) {
          const key = d * 3 + rot;
          // Same seeds at every level: same cards, same bot coin flips, same advice coins.
          Math.random = C.rng(C.mix(job.seed + 99, key)); // the engine's own simulations
          const ownRng = C.rng(C.mix(job.seed + 33, key)); // the weak player's coin flips
          const heroPolicy = (i) => {
            total++;
            const coin = C.rng(C.mix(C.mix(job.seed + 55, key), i.handNo * 4096 + i.decision))();
            if (coin < p) {
              followed++;
              return C.heroAction(i.t, i.seat, i.hole, i.board, i.level, ctx, counters).act;
            }
            return weakAction(job.player, i.t, i.seat, i.hole, i.board, ownRng);
          };
          const r = C.playMatch({ seed: job.seed, dealSet: d, rotation: rot, bots, tracker, ctx, botRng: C.rng(C.mix(job.seed + 7, key)), counters, heroPolicy });
          set.w += r.heroWon ? 1 : 0; set.bbSum += r.bbSum; set.hands += r.hands;
        }
        sets.push(set);
      }
      out.push({ p, sets, followed, total, noAnswer: counters.noAnswer });
    }
    parentPort.postMessage(out);
  });
  return;
}

/* ---------------- main ---------------- */
function args() {
  const a = process.argv.slice(2), o = {};
  for (let i = 0; i < a.length; i++) if (a[i].startsWith('--')) o[a[i].slice(2)] = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true;
  return {
    matches: Number(o.matches) || 10000,
    iters: Number(o.iters) || 1500,
    seed: Number(o.seed) || 1,
    workers: Math.max(1, Number(o.workers) || Math.min(15, os.cpus().length - 1)),
    players: String(o.players || Object.keys(PLAYERS).join(',')).split(',').filter((x) => PLAYERS[x]),
    groups: String(o.groups || Object.keys(GROUPS).join(',')).split(',').filter((x) => GROUPS[x]),
    out: o.out || path.join(__dirname, '..', 'docs', 'advice-benchmark-results.md'),
  };
}

// Statistics for one level, and its paired difference against level 0.
function stats(C, base, cur) {
  const m = cur.sets.length;
  const n = 3 * m, wins = cur.sets.reduce((a, s) => a + s.w, 0);
  const [lo, hi] = C.wilson(wins, n);
  const bb = C.bbPerHandCI(cur.sets);
  const ratio = (sets) => sets.reduce((a, s) => a + s.bbSum, 0) / sets.reduce((a, s) => a + s.hands, 0);
  const nBar = (sets) => sets.reduce((a, s) => a + s.hands, 0) / sets.length;
  const r1 = ratio(cur.sets), r0 = ratio(base.sets), n1 = nBar(cur.sets), n0 = nBar(base.sets);
  // Paired, deal set by deal set: win-rate gain and BB-per-hand gain (the
  // BB-per-hand one uses the usual linear approximation for a ratio).
  const dw = cur.sets.map((s, i) => (s.w - base.sets[i].w) / 3);
  const db = cur.sets.map((s, i) => (s.bbSum - r1 * s.hands) / n1 - (base.sets[i].bbSum - r0 * base.sets[i].hands) / n0);
  const meanSd = (xs) => { const mu = xs.reduce((a, x) => a + x, 0) / xs.length; return [mu, Math.sqrt(xs.reduce((a, x) => a + (x - mu) ** 2, 0) / (xs.length - 1))]; };
  const [mw, sw] = meanSd(dw), [, sb] = meanSd(db);
  const z = 1.96;
  return {
    p: cur.p, n, rate: wins / n, lo, hi, bb,
    dWin: { mean: mw, lo: mw - (z * sw) / Math.sqrt(m), hi: mw + (z * sw) / Math.sqrt(m) },
    dBB: { mean: r1 - r0, lo: r1 - r0 - (z * sb) / Math.sqrt(m), hi: r1 - r0 + (z * sb) / Math.sqrt(m) },
    fee: lo > FEE_BREAK_EVEN ? 'yes' : hi < FEE_BREAK_EVEN ? 'no' : 'not clear',
    followedPct: cur.total ? cur.followed / cur.total : 0,
    noAnswer: cur.noAnswer,
  };
}

(async function main() {
  const C = require('./sim-core.js');
  const opt = args();
  const t0 = Date.now();
  const dealSets = Math.ceil(opt.matches / 3);
  console.log(`Spin Advisor advice benchmark: ${dealSets * 3} matches per case, levels ${LEVELS.map((p) => p * 100 + '%').join('/')}, ${opt.iters} simulations per decision, seed ${opt.seed}, ${opt.workers} workers`);
  const cases = [];
  const jobs = [];
  for (const g of opt.groups) for (const pl of opt.players) {
    const c = { group: g, player: pl, blocks: [] };
    cases.push(c);
    for (let d = 0, b = 0; d < dealSets; d += 10, b++) jobs.push({ c, b, msg: { group: g, player: pl, seed: opt.seed, iters: opt.iters, from: d, to: Math.min(dealSets, d + 10) } });
  }
  const total = jobs.length;
  let done = 0, lastPct = -1;
  const pool = Array.from({ length: opt.workers }, () => new Worker(__filename));
  try {
    await Promise.all(pool.map((w) => (async () => {
      while (jobs.length) {
        const job = jobs.shift();
        const res = await new Promise((resolve, reject) => {
          const onMsg = (m) => { w.off('error', onErr); resolve(m); };
          const onErr = (e) => { w.off('message', onMsg); reject(e); };
          w.once('message', onMsg); w.once('error', onErr); w.postMessage(job.msg);
        });
        job.c.blocks[job.b] = res;
        done++;
        const pct = Math.floor((100 * done) / total);
        if (pct >= lastPct + 5) { lastPct = pct; process.stderr.write(`  ${pct}% (${Math.round((Date.now() - t0) / 1000)} s)\n`); }
      }
    })()));
  } finally {
    await Promise.all(pool.map((w) => w.terminate()));
  }
  // Join the blocks back together, in deal-set order, for each level.
  const results = cases.map((c) => {
    const levels = LEVELS.map((p, k) => ({
      p, sets: c.blocks.flatMap((b) => b[k].sets),
      followed: c.blocks.reduce((a, b) => a + b[k].followed, 0), total: c.blocks.reduce((a, b) => a + b[k].total, 0),
      noAnswer: c.blocks.reduce((a, b) => a + b[k].noAnswer, 0),
    }));
    return { group: c.group, player: c.player, rows: levels.map((l) => stats(C, levels[0], l)) };
  });
  const P = (x) => (x * 100).toFixed(1) + '%';
  for (const r of results) {
    const a = r.rows[0], b = r.rows[4];
    console.log(`  ${PLAYERS[r.player]} vs ${GROUPS[r.group].label}: win ${P(a.rate)} -> ${P(b.rate)} (gain ${(b.dWin.mean * 100).toFixed(1)} pts [${(b.dWin.lo * 100).toFixed(1)}, ${(b.dWin.hi * 100).toFixed(1)}]), BB/hand ${a.bb.mean.toFixed(3)} -> ${b.bb.mean.toFixed(3)}`);
  }
  const secs = Math.round((Date.now() - t0) / 1000);
  fs.mkdirSync(path.dirname(opt.out), { recursive: true });
  fs.writeFileSync(opt.out, report(opt, results, secs, dealSets * 3));
  console.log(`Done in ${secs} s. Results saved to ${path.relative(process.cwd(), opt.out)}`);
})().catch((e) => { console.error(e); process.exitCode = 1; });

function report(opt, results, secs, matches) {
  const P = (x) => (x * 100).toFixed(1) + '%';
  const pts = (x) => (x >= 0 ? '+' : '') + (x * 100).toFixed(1);
  const B = (x) => (x >= 0 ? '+' : '') + x.toFixed(3);
  const sig = (d) => (d.lo > 0 ? 'helps' : d.hi < 0 ? 'hurts' : 'no clear effect');
  let version = '';
  try {
    const git = (c) => require('child_process').execSync(c, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    version = ` (code version \`${git('git rev-parse --short HEAD')}\``;
    if (git('git status --porcelain')) version += ', plus uncommitted changes';
    version += ')';
  } catch (e) { /* not a git checkout */ }
  const L = [
    '# Advice benchmark results (simulated players)',
    '',
    '> **Simulated players, not real people.** Three weak players with fixed, simple rules play the same matches without and with the engine\'s advice. The results show what the advice does for these simulated players against simple bots, not what it would do for a real person.',
    '',
    `Generated by \`node tools/advice-benchmark.js\` on ${new Date().toLocaleDateString('en-CA')}${version}.`,
    '',
    `* **Matches per case:** ${matches.toLocaleString('en-US')} (each set of cards played three times with the seats rotated). A case is one player, one opponent group and one level of following the advice.`,
    '* **Game:** 3 players, 500 chips each, blinds from 10/20 rising every 6 hands (the app\'s defaults), winner takes all.',
    `* **Engine settings:** ${opt.iters.toLocaleString('en-US')} simulations per decision, push/fold below 13 BB, opponent tracker reset every 30 matches.`,
    `* **Seed:** ${opt.seed} (the same seed gives the same results). Run time: ${Math.round(secs / 60)} min on ${opt.workers} CPU cores.`,
    `* **Fee:** with a 7% site fee, a player needs to win ${P(FEE_BREAK_EVEN)} of matches to break even.`,
    '',
    '## Without vs with the program (0% vs 100% of the advice followed)',
    '',
    '| Player | Opponents | Win rate without | Win rate with | Gain (95% range) | BB/hand without | BB/hand with | Gain (95% range) | Covers the 7% fee with the program? |',
    '|---|---|---|---|---|---|---|---|---|',
    ...results.map((r) => {
      const a = r.rows[0], b = r.rows[4];
      return `| ${PLAYERS[r.player]} | ${GROUPS[r.group].label} | ${P(a.rate)} | **${P(b.rate)}** | **${pts(b.dWin.mean)} pts** (${pts(b.dWin.lo)} to ${pts(b.dWin.hi)}) | ${B(a.bb.mean)} | **${B(b.bb.mean)}** | **${B(b.dBB.mean)}** (${B(b.dBB.lo)} to ${B(b.dBB.hi)}) | ${b.fee} (without: ${a.fee}) |`;
    }),
    '',
    '"pts" means percentage points: going from 30% to 40% is +10 pts. "Covers the fee" is "yes" when the whole 95% range of the win rate is above 35.8%, "no" when it is all below, and "not clear" otherwise.',
    '',
    '## Every level of following the advice',
    '',
  ];
  for (const r of results) {
    L.push(`### ${PLAYERS[r.player]} vs ${GROUPS[r.group].label}`, '',
      '| Advice followed | Win rate (95% range) | Gain vs 0% (95% range) | BB/hand (95% range) | Gain vs 0% (95% range) | Effect on BB/hand | Covers the fee? |',
      '|---|---|---|---|---|---|---|');
    for (const x of r.rows) {
      L.push(`| ${x.p * 100}%${x.p === 0 ? ' (without)' : ''} | ${P(x.rate)} (${P(x.lo)} to ${P(x.hi)}) | ${x.p === 0 ? '' : `${pts(x.dWin.mean)} pts (${pts(x.dWin.lo)} to ${pts(x.dWin.hi)})`} | ${B(x.bb.mean)} (${B(x.bb.lo)} to ${B(x.bb.hi)}) | ${x.p === 0 ? '' : `${B(x.dBB.mean)} (${B(x.dBB.lo)} to ${B(x.dBB.hi)})`} | ${x.p === 0 ? '' : sig(x.dBB)} | ${x.fee} |`);
    }
    L.push('');
  }
  L.push(
    '## The simulated players (rules fixed before the first run)',
    '',
    '* **Folds too much:** before the flop, goes all-in with half of the Nash all-in range and calls an all-in with 35% of the Nash calling range. After the flop, bets only with two pair or better; facing a bet, calls with two pair or better and folds everything else.',
    '* **Calls too much:** before the flop, goes all-in with the Nash range but calls an all-in with a range three times wider. After the flop, bets a strong hand and never bluffs; facing a bet, calls with a pair or better, and half the time with nothing.',
    '* **Beginner (hand strength only):** the same rules at every blind level, ignoring stack sizes and odds. Before the flop, raises to 3 BB with the top 15% of hands, calls any bet short of an all-in with the top 40%, calls an all-in with the top 20%, folds the rest. After the flop, bets or raises with two pair or better, calls with a pair, folds with nothing.',
    '* **Following the advice p% of the time:** before each decision a seeded coin decides whether the player follows the engine or plays their own way. The coin is the same at every level, so the five versions of each match stay comparable.',
    '',
    '**The opponents:** "weak bots" are one tight bot (folds too much) and one loose bot (calls all-ins too much); "Nash bots" play the app\'s all-in charts. Their rules are in [benchmark-results.md](benchmark-results.md).',
    '',
    '**Caveats:**',
    '* The gains use paired 95% ranges: each deal set is compared with itself at 0%, so most of the luck of the cards cancels out.',
    '* At 100% every player simply follows the engine, so the three players get exactly the same results there. They match [benchmark-results.md](benchmark-results.md), which used the same cards and seeds.',
    '* The players and bots are simple and never adapt. Real people are more varied, and a real player using the tool would also make typing mistakes and lose time (README, section 7.5).',
    ...results.flatMap((r) => r.rows.filter((x) => x.noAnswer).map((x) => `* ${PLAYERS[r.player]} vs ${GROUPS[r.group].label} at ${x.p * 100}%: ${x.noAnswer} decisions without an engine answer.`)),
    '',
  );
  return L.join('\n');
}
