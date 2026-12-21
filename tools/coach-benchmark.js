// ============================================================================
// FILE: tools/coach-benchmark.js  (does the AI coach spot a leak the engine misses?)
//
// WHAT THIS FILE IS FOR
// The maths engine assumes opponents bet for sensible reasons. This test gives
// it an opponent with one hidden leak: a "river bluffer" that bets the last
// card with most of its weak hands. The script plays simulated matches, saves
// the hard spots where the hero faces that bot's river bet, then compares on
// exactly the same spots:
//   * the engine's decision alone;
//   * the AI coach's decision (Claude), which sees the bot's history,
//     including the cards it showed at showdown;
//   * a simple "always call" baseline, for context.
// Each decision is scored with the real cards (known in a simulation), in big
// blinds won or lost compared with folding.
//
// HOW TO RUN IT (in your own terminal; it calls the paid Claude API)
//   PowerShell:  $env:ANTHROPIC_API_KEY = "sk-ant-..."
//                node tools/coach-benchmark.js
// Options: --calls 40 (maximum questions sent), --model haiku|sonnet|opus,
// --effort low|medium|high, --warmup 300 (hands played before collecting
// spots), --seed 1.
//   node tools/coach-benchmark.js --offline --calls 300
// compares the engine with "always call" on the same spots, with no API call
// and no key needed (free, a few minutes).
//   node tools/coach-benchmark.js --estimate
// finds the spots and prints the estimated cost of the real run, then stops
// (no API call, no key needed).
//
// SAFETY AND COST
// * The API key is read ONLY from the ANTHROPIC_API_KEY environment variable.
//   It is never printed, logged, or written to any file or output.
// * The number of questions is capped (--calls), the default model is the
//   cheapest (Claude Haiku 5.5), and the estimated cost is shown before
//   anything is sent. Nothing is sent until you type "yes".
// ============================================================================
'use strict';
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const C = require('./sim-core.js');
const SA = C.SA;
require(path.join(__dirname, '..', 'js', 'coach.js')); // the app's coach prompt, answer format and checks

const MODELS = { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-5', opus: 'claude-opus-5-5' };
// Neutral names, so nothing in a name hints at the leak. Villain 1 is the river bluffer.
const BOTS = [{ name: 'Villain 1', kind: 'bluffer' }, { name: 'Villain 2', kind: 'nash' }];
const LEAKY = BOTS[0].name;

function args() {
  const a = process.argv.slice(2), o = {};
  for (let i = 0; i < a.length; i++) if (a[i].startsWith('--')) o[a[i].slice(2)] = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true;
  const model = MODELS[String(o.model || 'haiku').toLowerCase()] || String(o.model);
  return {
    calls: Math.max(1, Math.min(500, Number(o.calls) || 40)),
    model,
    effort: ['low', 'medium', 'high'].includes(o.effort) ? o.effort : 'medium',
    warmup: Number(o.warmup) >= 0 ? Number(o.warmup) : 300,
    seed: Number(o.seed) || 1,
    iters: Number(o.iters) || 1500,
    out: o.out || path.join(__dirname, '..', 'docs', 'coach-benchmark-results.md'),
    offline: !!o.offline,
    estimate: !!o.estimate,
  };
}

// A deep copy of a table, so a saved spot can be replayed with any decision.
function cloneTable(t) { return Object.setPrototypeOf(JSON.parse(JSON.stringify(t)), SA.Table.prototype); }

/* ---------------- 1. play matches and collect the hard spots ---------------- */
// A spot qualifies when: the hero must act on the river, faces a bet from the
// river bluffer, and only those two players are left in the hand. That's the
// exact situation where the leak matters.
function collectSpots(opt) {
  // The engine's own simulations use Math.random: seed it so the same seed
  // always gives the same spots and the same engine decisions.
  Math.random = C.rng(C.mix(opt.seed + 99, 1));
  const tracker = new SA.Tracker();
  const ctx = { mode: 'chip', tracker, pushFoldBB: 13, iterations: opt.iters };
  const history = [];
  const spots = [];
  let handsSeen = 0;
  for (let d = 0; spots.length < opt.calls && d < 20000; d++) {
    for (let rot = 0; rot < 3 && spots.length < opt.calls; rot++) {
      C.playMatch({
        seed: opt.seed, dealSet: d, rotation: rot, bots: BOTS, tracker, ctx, history,
        botRng: C.rng(C.mix(opt.seed + 11, d * 3 + rot)),
        onHeroSpot: (s) => {
          if (spots.length >= opt.calls || history.length < opt.warmup || !s.rec) return;
          const t = s.t, L = t.legal(s.seat);
          if (t.street !== 'river' || L.toCall <= 0) return;
          const inHand = t.seats.map((_, j) => j).filter((j) => t.inHand(j));
          const opp = inHand.find((j) => j !== s.seat);
          if (inHand.length !== 2 || s.players[opp].name !== LEAKY) return;
          spots.push({
            table: cloneTable(t), seat: s.seat, deal: s.deal, level: s.level, st: s.st, rec: s.rec, handNo: s.handNo,
            payload: SA.Coach.buildPayload({ st: s.st, table: t, rec: s.rec, mode: 'chip', payouts: [0.8, 0.1, 0.1], multiplier: 2, hands: history.slice(), tracker, handNo: s.handNo + 1 }),
            oppHole: s.deal.hole[opp].map(SA.cardStr).join(' '),
          });
        },
      });
      handsSeen = history.length;
    }
  }
  return { spots, handsSeen, ctx };
}

/* ---------------- 2. score a decision with the real cards ---------------- */
// Replays the saved spot with the given hero decision, lets the hand finish
// (the bot answers with its normal policy, the hero follows the engine for any
// later decision), and returns the chips won compared with folding, in BB.
function scoreDecision(spot, category, raiseTo, ctx) {
  const t = cloneTable(spot.table);
  const seat = spot.seat, before = t.seats[seat].stack;
  t.act(seat, category, raiseTo);
  const r = C.rng(12345);
  const board = spot.deal.board;
  let guard = 0;
  while (!t.handOver && guard++ < 50) {
    const j = t.toAct;
    if (j === seat) { const h = C.heroAction(t, j, spot.deal.hole[j], board, spot.level, ctx, { decisions: 0, noAnswer: 0 }); t.act(j, h.act[0], h.act[1]); }
    else { const a = C.botAction(t, j, spot.deal.hole[j], board, BOTS.find((b) => b.name === t.seats[j].name).kind, r); t.act(j, a[0], a[1]); }
  }
  if (t.needsShowdown) t.showdown(t.seats.map((_, j) => (t.inHand(j) ? SA.evalCards(spot.deal.hole[j].concat(board), 7) : 0)));
  return (t.seats[seat].stack - before) / t.bb;
}

/* ---------------- offline check: engine vs "always call", no API ---------------- */
// Shows how much the engine leaves on the table against the leak, before any
// money is spent on the coach. Returns plain numbers; prints nothing.
function offlineCompare(opt) {
  const { spots, handsSeen, ctx } = collectSpots(opt);
  const rows = spots.map((s) => {
    const L = s.table.legal(s.seat);
    const eng = scoreDecision(s, s.rec.category, s.rec.category === 'raise' ? (s.rec.amount || L.minRaiseTo) : undefined, ctx);
    const call = scoreDecision(s, 'call', undefined, ctx);
    return { eng, call, cat: s.rec.category };
  });
  const folds = rows.filter((r) => r.cat === 'fold');
  return {
    spots: rows.length, handsSeen,
    engine: meanCI(rows.map((r) => r.eng)), call: meanCI(rows.map((r) => r.call)), diff: meanCI(rows.map((r) => r.call - r.eng)),
    folds: folds.length, foldsThatWouldWin: folds.filter((r) => r.call > 0).length,
  };
}

/* ---------------- 3. ask the coach ---------------- */
function makeClient(key) {
  require(path.join(__dirname, '..', 'js', 'vendor', 'anthropic-sdk.js')); // Anthropic's official SDK, bundled with the app
  const { Anthropic, betaJSONSchemaOutputFormat } = globalThis.AnthropicSDK;
  return { client: new Anthropic({ apiKey: key, maxRetries: 2, timeout: 120 * 1000 }), Anthropic, betaJSONSchemaOutputFormat };
}
async function askCoach(api, opt, payload) {
  const params = {
    model: opt.model,
    max_tokens: 16000,
    cache_control: { type: 'ephemeral' },
    system: SA.Coach.SYSTEM,
    output_config: { effort: opt.effort, format: api.betaJSONSchemaOutputFormat(SA.Coach.SCHEMA) },
    messages: [{ role: 'user', content: 'Current spot (JSON):\n' + JSON.stringify(payload) }],
  };
  // Same refusal fallback as the app (not available on Haiku).
  if (opt.model !== 'claude-haiku-5-5') { params.betas = ['server-side-fallback-2026-07-01']; params.fallbacks = 'default'; }
  const res = await api.client.beta.messages.parse(params);
  const u = res.usage || {};
  const usage = { input: u.input_tokens || 0, output: u.output_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0 };
  const cost = SA.Coach.costOf(usage, res.model || opt.model, 'standard');
  if (res.stop_reason === 'refusal') return { error: 'refused', cost, usage };
  if (res.stop_reason === 'max_tokens') return { error: 'cut off (max_tokens)', cost, usage };
  if (!res.parsed_output || !res.parsed_output.action) return { error: 'unreadable answer', cost, usage };
  return { advice: res.parsed_output, cost, usage, model: res.model };
}

/* ---------------- cost estimate ---------------- */
// Input tokens from the real size of the collected questions (about 3.5
// characters per token); typical output from the coach's usual answer length;
// worst case if every answer used the full 16,000-token limit. Prompt caching
// can only make the real cost lower.
function estimateCost(opt, spots) {
  const P = SA.Coach.PRICES[opt.model];
  const inTok = spots.reduce((a, s) => a + Math.ceil((SA.Coach.SYSTEM.length + JSON.stringify(SA.Coach.SCHEMA).length + JSON.stringify(s.payload).length) / 3.5) + 300, 0);
  return { inTok, typical: (inTok * P[0] + spots.length * 2000 * P[3]) / 1e6, worst: (inTok * P[0] + spots.length * 16000 * P[3]) / 1e6 };
}
function printEstimate(opt, spots, handsSeen) {
  const c = estimateCost(opt, spots);
  console.log(`\nFound ${spots.length} spots in ${handsSeen} simulated hands.`);
  console.log(`Model: ${opt.model}, effort: ${opt.effort}, questions: ${spots.length} (one per spot), about ${Math.round(c.inTok / spots.length)} input tokens each.`);
  console.log(`Estimated cost: about $${c.typical.toFixed(3)} (at most $${c.worst.toFixed(3)} if every answer used the full token limit).`);
}

/* ---------------- helpers ---------------- */
const meanCI = (xs) => {
  const n = xs.length; if (!n) return { mean: 0, lo: 0, hi: 0 };
  const m = xs.reduce((a, x) => a + x, 0) / n;
  const sd = n > 1 ? Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (n - 1)) : 0;
  return { mean: m, lo: m - (1.96 * sd) / Math.sqrt(n), hi: m + (1.96 * sd) / Math.sqrt(n) };
};
function confirm(q) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(q, (a) => { rl.close(); resolve(String(a).trim().toLowerCase() === 'yes'); });
  });
}

/* ---------------- main ---------------- */
async function main() {
  const opt = args();
  if (opt.offline) {
    console.log(`Offline check (no API, no key): up to ${opt.calls} river spots against the river bluffer...`);
    const r = offlineCompare(opt);
    const f = (x) => (x >= 0 ? '+' : '') + x.toFixed(2);
    console.log(`Spots: ${r.spots} (from ${r.handsSeen} simulated hands).`);
    console.log(`Average result per spot vs folding: engine ${f(r.engine.mean)} BB, always call ${f(r.call.mean)} BB.`);
    console.log(`Always call minus engine: ${f(r.diff.mean)} BB per spot (95% range ${f(r.diff.lo)} to ${f(r.diff.hi)}).`);
    console.log(`The engine folded ${r.folds} times; calling would have won ${r.foldsThatWouldWin} of those.`);
    return;
  }
  if (opt.estimate) {
    if (!SA.Coach.PRICES[opt.model]) { console.error(`Unknown model "${opt.model}". Use --model haiku, sonnet or opus.`); process.exit(1); }
    console.log(`Cost estimate only (no API, no key): collecting up to ${opt.calls} river spots...`);
    const { spots, handsSeen } = collectSpots(opt);
    printEstimate(opt, spots, handsSeen);
    console.log('Nothing was sent.');
    return;
  }
  // The key is read once, from the environment only, and kept in this variable.
  // It is never printed. Any error text is scrubbed of it before being shown.
  const KEY = process.env.ANTHROPIC_API_KEY || '';
  const scrub = (msg) => (KEY ? String(msg).split(KEY).join('[redacted]') : String(msg));
  if (!KEY.trim()) {
    console.error('ANTHROPIC_API_KEY is not set, so the coach cannot be asked.\n'
      + 'In PowerShell, set it for this terminal only, then run the script again:\n'
      + '  $env:ANTHROPIC_API_KEY = "sk-ant-..."\n'
      + '  node tools/coach-benchmark.js\n'
      + 'The key is read only from this variable. It is never printed or saved.');
    process.exit(1);
  }
  if (!SA.Coach.PRICES[opt.model]) { console.error(`Unknown model "${opt.model}". Use --model haiku, sonnet or opus.`); process.exit(1); }
  if (!process.stdin.isTTY) { console.error('This script asks for confirmation before spending money. Run it in an interactive terminal.'); process.exit(1); }

  console.log(`Collecting up to ${opt.calls} river spots against the river bluffer (after ${opt.warmup} warm-up hands)...`);
  const { spots, handsSeen, ctx } = collectSpots(opt);
  if (!spots.length) { console.error('No qualifying spots were found. Try a lower --warmup.'); process.exit(1); }

  printEstimate(opt, spots, handsSeen);
  if (!(await confirm('Type yes to send these questions to the Anthropic API: '))) { console.log('Cancelled. Nothing was sent.'); return; }

  const api = makeClient(KEY);
  const rows = [];
  let cost = 0, failed = 0;
  for (let i = 0; i < spots.length; i++) {
    const s = spots[i];
    let ans;
    try { ans = await askCoach(api, opt, s.payload); }
    catch (e) {
      const fatal = e instanceof api.Anthropic.AuthenticationError || e instanceof api.Anthropic.PermissionDeniedError;
      console.error(`\nQuestion ${i + 1} failed: ${scrub(e.message || e)}`);
      if (fatal) { console.error('Stopping: the key was rejected or has no access to this model.'); break; }
      failed++; continue;
    }
    cost += ans.cost || 0;
    if (ans.error) { failed++; console.log(`  ${i + 1}/${spots.length}: no usable answer (${ans.error})`); continue; }
    const L = s.table.legal(s.seat);
    const coach = SA.Coach.normalize(ans.advice, L);
    const engCat = s.rec.category, engTo = s.rec.category === 'raise' ? (s.rec.amount || L.minRaiseTo) : undefined;
    const row = {
      eng: scoreDecision(s, engCat, engTo, ctx),
      coach: scoreDecision(s, coach.category, coach.category === 'raise' ? coach.raiseTo : undefined, ctx),
      call: scoreDecision(s, 'call', undefined, ctx),
      engCat, coachCat: coach.category, agree: coach.category === engCat, oppHole: s.oppHole,
    };
    rows.push(row);
    console.log(`  ${i + 1}/${spots.length}: engine ${engCat} (${row.eng.toFixed(1)} BB), coach ${coach.category} (${row.coach.toFixed(1)} BB)`);
  }
  if (!rows.length) { console.log(`No answers to compare. Spent about $${cost.toFixed(3)}.`); return; }
  const report = summarise(opt, rows, cost, failed, handsSeen);
  console.log('\n' + report.text);
  fs.mkdirSync(path.dirname(opt.out), { recursive: true });
  fs.writeFileSync(opt.out, report.md);
  console.log(`Results saved to ${path.relative(process.cwd(), opt.out)} (the file contains no key).`);
}

function summarise(opt, rows, cost, failed, handsSeen) {
  const E = meanCI(rows.map((r) => r.eng)), K = meanCI(rows.map((r) => r.coach)), A = meanCI(rows.map((r) => r.call));
  const D = meanCI(rows.map((r) => r.coach - r.eng));
  const dis = rows.filter((r) => !r.agree);
  const coachBetter = dis.filter((r) => r.coach > r.eng).length, engBetter = dis.filter((r) => r.eng > r.coach).length;
  const f = (x) => (x >= 0 ? '+' : '') + x.toFixed(2);
  const verdict = D.lo > 0 ? 'the coach did significantly better than the engine' : D.hi < 0 ? 'the engine did significantly better than the coach' : 'no significant difference yet (more spots needed)';
  const text = [
    `Spots compared: ${rows.length} (${failed} without a usable answer). Cost: about $${cost.toFixed(3)}.`,
    `Average result per spot vs folding: engine ${f(E.mean)} BB, coach ${f(K.mean)} BB, always call ${f(A.mean)} BB.`,
    `Coach minus engine: ${f(D.mean)} BB per spot (95% range ${f(D.lo)} to ${f(D.hi)}): ${verdict}.`,
    `They disagreed on ${dis.length} spots: the coach was right on ${coachBetter}, the engine on ${engBetter}.`,
  ].join('\n');
  const md = [
    '# Coach benchmark results (simulated)',
    '',
    '> **Simulated results.** One opponent is a bot with a single hidden leak: it bluffs the river with most of its weak hands. Each spot is a river decision where the hero faces that bot\'s bet, heads-up. Scores use the real cards, in big blinds won or lost compared with folding.',
    '',
    `Generated by \`node tools/coach-benchmark.js\` on ${new Date().toISOString().slice(0, 10)}. Model: \`${opt.model}\`, effort: ${opt.effort}, seed ${opt.seed}, ${opt.warmup} warm-up hands (${handsSeen} simulated hands in total).`,
    '',
    '| Decision maker | Average BB per spot | 95% range |',
    '|---|---|---|',
    `| Engine alone | ${f(E.mean)} | ${f(E.lo)} to ${f(E.hi)} |`,
    `| Engine + AI coach (coach's decision) | ${f(K.mean)} | ${f(K.lo)} to ${f(K.hi)} |`,
    `| Always call (baseline) | ${f(A.mean)} | ${f(A.lo)} to ${f(A.hi)} |`,
    '',
    `* **Coach minus engine:** ${f(D.mean)} BB per spot (95% range ${f(D.lo)} to ${f(D.hi)}): ${verdict}.`,
    `* **Agreement:** ${rows.length - dis.length} of ${rows.length} spots. On the ${dis.length} disagreements, the coach's choice did better ${coachBetter} times and the engine's ${engBetter} times.`,
    `* **Answers:** ${rows.length} usable, ${failed} without a usable answer. Estimated cost: $${cost.toFixed(3)}.`,
    '',
    `**Caveats:** ${rows.length} spots is still a small sample, and one simple bot is not a person.`,
    ' This tests one narrow question: can the coach use an opponent\'s history to correct the engine against a clear leak?',
    '',
  ].join('\n');
  return { text, md };
}

if (require.main === module) main().catch((e) => { console.error(String(e && e.message ? e.message : e).split(process.env.ANTHROPIC_API_KEY || '\u0000').join('[redacted]')); process.exitCode = 1; });
module.exports = { collectSpots, scoreDecision, cloneTable, offlineCompare, args };
