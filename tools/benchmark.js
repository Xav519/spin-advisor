// ============================================================================
// FILE: tools/benchmark.js  (does following the engine actually win more?)
//
// WHAT THIS FILE IS FOR
// Plays thousands of simulated 3-player Spin & Go matches in which the hero
// always follows the engine's advice (advisor.js), against bots with known
// styles. It reports the hero's match win rate against the 33.3% that pure
// chance gives, and the average big blinds won per hand, each with a 95%
// confidence interval, then saves the results to docs/benchmark-results.md.
//
// HOW TO RUN IT
//   node tools/benchmark.js                  10,000 matches per opponent mix
//   node tools/benchmark.js --matches 3000   fewer matches, faster
// Other options: --iters 1500 (simulations per decision), --seed 1,
// --workers N (CPU cores to use), --mixes nash,tight,loose,random,tight+loose.
// No internet and no API key are needed: everything runs on this computer.
//
// HOW LUCK IS REDUCED
// Duplicate deals: every set of cards is played three times, with the players
// rotated, so the hero gets each seat's cards once. A lucky deal for the
// hero in one rotation is a lucky deal for a bot in another.
//
// WHAT IT DOES NOT SHOW
// How the engine does against real people. These bots are simple and have
// fixed habits; real players adapt. Live tests are still to come.
// ============================================================================
'use strict';
const os = require('os');
const fs = require('fs');
const path = require('path');
const { Worker, isMainThread, parentPort } = require('worker_threads');

// Opponent mixes: the two bots the hero plays against in each experiment.
const MIXES = {
  nash: ['nash', 'nash'],
  tight: ['tight', 'tight'],
  loose: ['loose', 'loose'],
  random: ['random', 'random'],
  'tight+loose': ['tight', 'loose'],
};
const LABEL = {
  nash: 'Two Nash bots (sound push/fold play)',
  tight: 'Two tight bots (fold too much)',
  loose: 'Two loose bots (call all-ins too much)',
  random: 'Two random bots',
  'tight+loose': 'One tight bot and one loose bot',
};

/* ---------------- worker: plays a chunk of deal sets ---------------- */
if (!isMainThread) {
  const C = require('./sim-core.js');
  parentPort.on('message', (job) => {
    // Each job is a fixed block of deal sets (30 matches, like one long session)
    // with its own fresh opponent tracker, which learns from every hand of the
    // block, as in the app. Fixed blocks keep results identical for a given
    // seed, whatever the number of workers.
    const tracker = new C.SA.Tracker();
    const ctx = { mode: 'chip', tracker, pushFoldBB: C.DEFAULTS.pushFoldBB, iterations: job.iters };
    const bots = MIXES[job.mix].map((kind, i) => ({ name: `Bot ${'AB'[i]} (${kind})`, kind }));
    const counters = { decisions: 0, noAnswer: 0 };
    const results = [];
    for (let d = job.from; d < job.to; d++) {
      for (let rot = 0; rot < 3; rot++) {
        // The engine's own simulations use Math.random; seeding it per match
        // makes every run with the same seed give exactly the same results.
        Math.random = C.rng(C.mix(job.seed + 99, d * 3 + rot));
        const r = C.playMatch({ seed: job.seed, dealSet: d, rotation: rot, bots, tracker, ctx, botRng: C.rng(C.mix(job.seed + 7, d * 3 + rot)), counters });
        results.push({ w: r.heroWon ? 1 : 0, u: r.unfinished ? 1 : 0, bbSum: r.bbSum, hands: r.hands, hp: r.handsPlayed });
      }
    }
    parentPort.postMessage({ results, counters });
  });
  return;
}

/* ---------------- main: hands out work, collects results ---------------- */
function args() {
  const a = process.argv.slice(2), o = {};
  for (let i = 0; i < a.length; i++) if (a[i].startsWith('--')) o[a[i].slice(2)] = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true;
  return {
    matches: Number(o.matches) || 10000,
    iters: Number(o.iters) || 1500,
    seed: Number(o.seed) || 1,
    workers: Math.max(1, Number(o.workers) || Math.min(15, os.cpus().length - 1)),
    mixes: String(o.mixes || Object.keys(MIXES).join(',')).split(',').filter((m) => MIXES[m]),
    out: o.out || path.join(__dirname, '..', 'docs', 'benchmark-results.md'),
  };
}

async function runMix(opt, mixName, pool) {
  const dealSets = Math.ceil(opt.matches / 3);
  const chunk = 10; // deal sets per job (30 matches); fixed, so results don't depend on --workers
  const jobs = [];
  for (let d = 0; d < dealSets; d += chunk) jobs.push({ mix: mixName, seed: opt.seed, iters: opt.iters, from: d, to: Math.min(dealSets, d + chunk) });
  const all = [];
  const counters = { decisions: 0, noAnswer: 0 };
  let done = 0;
  await Promise.all(pool.map((w) => (async () => {
    while (jobs.length) {
      const job = jobs.shift();
      const res = await new Promise((resolve, reject) => {
        // Listen for this one answer only, and remove both listeners afterwards.
        const onMsg = (m) => { w.off('error', onErr); resolve(m); };
        const onErr = (e) => { w.off('message', onMsg); reject(e); };
        w.once('message', onMsg); w.once('error', onErr); w.postMessage(job);
      });
      all.push(...res.results);
      counters.decisions += res.counters.decisions; counters.noAnswer += res.counters.noAnswer;
      const before = Math.floor((10 * done) / dealSets);
      done += job.to - job.from;
      if (Math.floor((10 * done) / dealSets) > before) process.stderr.write(`  ${mixName}: ${Math.round((100 * done) / dealSets)}%\n`);
    }
  })()));
  return { all, counters };
}

function summarise(C, all) {
  const n = all.length, wins = all.reduce((a, x) => a + x.w, 0);
  const [lo, hi] = C.wilson(wins, n);
  const bb = C.bbPerHandCI(all);
  return {
    n, wins, rate: wins / n, lo, hi, bb,
    unfinished: all.reduce((a, x) => a + x.u, 0),
    avgHands: all.reduce((a, x) => a + x.hp, 0) / n,
    verdict: lo > 1 / 3 ? 'above chance' : hi < 1 / 3 ? 'below chance' : 'not significant',
  };
}

(async function main() {
  const C = require('./sim-core.js');
  const opt = args();
  const t0 = Date.now();
  console.log(`Spin Advisor benchmark: ${opt.matches} matches per mix, ${opt.iters} simulations per decision, seed ${opt.seed}, ${opt.workers} workers`);
  const pool = Array.from({ length: opt.workers }, () => new Worker(__filename));
  const rows = [];
  try {
    for (const m of opt.mixes) {
      const { all, counters } = await runMix(opt, m, pool);
      const s = summarise(C, all);
      rows.push(Object.assign({ mix: m, counters }, s));
      const P = (x) => (x * 100).toFixed(1) + '%';
      console.log(`  ${LABEL[m]}: win ${P(s.rate)} [${P(s.lo)}, ${P(s.hi)}] (${s.verdict}), ${s.bb.mean.toFixed(3)} BB/hand [${s.bb.lo.toFixed(3)}, ${s.bb.hi.toFixed(3)}]`);
    }
  } finally {
    await Promise.all(pool.map((w) => w.terminate()));
  }
  const secs = Math.round((Date.now() - t0) / 1000);
  fs.mkdirSync(path.dirname(opt.out), { recursive: true });
  fs.writeFileSync(opt.out, report(opt, rows, secs));
  console.log(`Done in ${secs} s. Results saved to ${path.relative(process.cwd(), opt.out)}`);
})().catch((e) => { console.error(e); process.exitCode = 1; });

function report(opt, rows, secs) {
  const P = (x) => (x * 100).toFixed(1) + '%';
  const B = (x) => (x >= 0 ? '+' : '') + x.toFixed(3);
  let version = '';
  try {
    const git = (c) => require('child_process').execSync(c, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    version = ` (code version \`${git('git rev-parse --short HEAD')}\``;
    if (git('git status --porcelain')) version += ', plus uncommitted changes'; // say so when the code differs from that version
    version += ')';
  } catch (e) { /* not a git checkout */ }
  const lines = [
    '# Benchmark results (simulated)',
    '',
    '> **These are simulated results, not results against real people.** The hero always follows the engine\'s advice; the opponents are simple bots with fixed habits. Live tests with consenting players are still planned.',
    '',
    `Generated by \`node tools/benchmark.js\` on ${new Date().toLocaleDateString('en-CA')}${version}.`,
    '',
    `* **Matches per opponent mix:** ${rows[0] ? rows[0].n.toLocaleString('en-US') : 0}, played as duplicate deals (each set of cards three times, players rotated, so the number asked for is rounded up to a multiple of 3).`,
    `* **Game:** 3 players, 500 chips each, blinds from 10/20 rising every 6 hands (the app's defaults), winner takes all (chip EV mode).`,
    `* **Engine settings:** ${opt.iters.toLocaleString('en-US')} simulations per decision, push/fold below 13 BB. The engine's opponent tracker learns from every hand, as in the app.`,
    `* **Seed:** ${opt.seed} (the same seed gives the same results). Run time: ${secs} s on ${opt.workers} CPU cores.`,
    '',
    '| Opponents | Matches | Hero win rate | 95% range | vs 33.3% | BB per hand | 95% range | Avg hands per match |',
    '|---|---|---|---|---|---|---|---|',
    ...rows.map((r) => `| ${LABEL[r.mix]} | ${r.n.toLocaleString('en-US')} | **${P(r.rate)}** | ${P(r.lo)} to ${P(r.hi)} | ${r.verdict} | **${B(r.bb.mean)}** | ${B(r.bb.lo)} to ${B(r.bb.hi)} | ${r.avgHands.toFixed(1)} |`),
    '',
    '**How to read it.** With three players, a random winner wins 33.3% of matches. "Above chance" means the whole 95% range is above 33.3%. BB per hand is the hero\'s average chip gain per hand played, in big blinds.',
    '',
    '**The bots:**',
    '* **Nash:** goes all-in and calls all-ins with exactly the push/fold ranges the app stores; after the flop, bets and calls with decent hands.',
    '* **Tight:** the same, but with ranges half as wide (folds too much).',
    '* **Loose:** calls all-ins with ranges 2.5 times wider than Nash (calls too much).',
    '* **Random:** picks a random legal action.',
    '',
    '**Caveats:**',
    '* The 95% ranges treat matches as independent. Duplicate deals make the three rotations of a deal set partly cancel each other out, so the true uncertainty is probably a little smaller.',
    '* The bots are much simpler than people. Beating them shows the engine plays soundly and punishes obvious leaks; it does not show an edge against real opponents.',
    ...rows.filter((r) => r.unfinished || r.counters.noAnswer).map((r) => `* ${LABEL[r.mix]}: ${r.unfinished} unfinished matches, ${r.counters.noAnswer} hero decisions without an engine answer.`),
    '',
  ];
  return lines.join('\n');
}
