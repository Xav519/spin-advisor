# Playing with Spin Advisor — how every function works

This guide explains what each part of the advisor does, how a recommendation is calculated, and how to read what it shows you.

> **Reading tip:** this is the most detailed document. If a poker word is unfamiliar (range, equity, pot odds, ICM…), check the two-minute glossary in [README.md, section 2](README.md#2-poker-words-in-2-minutes) first. Sections 1 to 3 need no maths; sections 4 to 6 explain the formulas.

The thresholds and formulas here are the ones in the code (`js/advisor.js`, `js/model.js`, `js/tracker.js`, `js/equity.js`).
For installation and configuration, see `Setup.md`; for the project overview and keyboard summary, see `README.md`.

---

## 1. The idea in one paragraph

You type in the hand as it is played: hole cards, each player's action, and the board. Every time it is the hero's turn,
the advisor estimates what each opponent is likely to hold, simulates thousands of possible outcomes, and picks the play that
is worth the most: in **chips** when the prize is winner-take-all, or in **prize money (ICM)** when 2nd and 3rd also pay.
It shows that play in big letters, with one sentence explaining why, and records whether the player followed it.

---

## 2. A hand from start to finish

| Step | What you do | What the advisor does |
|---|---|---|
| Deal | `N` | Posts the blinds, rotates the button, picks the blind level, clears the cards |
| Hole cards | type `A` `H` `K` `D`, or tap the grid | Ranks the hand ("AKo, top 3%") |
| Opponents act first | `F` / `C` / `R` / `P` for the seat to act | Updates stacks and bets, and remembers each action for that player's stats |
| Hero's turn | read the banner, then act (`↵` follows the AI) | Computes the recommendation (5–30 ms), logs it, and compares it with what the hero then does |
| Board | type the flop / turn / river cards when asked | Re-estimates ranges from the betting so far and recalculates equity |
| End of hand | `N` (choose the winner `1` `2` `3` / `S` if there was a showdown) | Settles the pot (with side pots), logs the hand, updates opponent stats, deals the next hand |

---

## 3. The screen, piece by piece

### 3.1 Action banner
The big coloured box. It shows **one** play and a one-sentence reason.

| Label | Colour | Meaning |
|---|---|---|
| `PUSH ALL-IN` | red | Move all-in (open shove, 3-bet shove, re-shove over a call, or postflop jam) |
| `CALL ALL-IN` | red | Call an opponent's all-in |
| `CALL`, `LIMP`, `CALL (COMPLETE)` | blue | Call the current bet (a limp is calling the big blind preflop) |
| `RAISE 2x (40)`, `RAISE TO 90`, `BET 59 (⅔ POT)` | green | Bet or raise to the shown total |
| `CHECK` | grey | Check |
| `FOLD` | dark grey | Fold |

The **reason line** always names the deciding numbers, for example
*"Profitable shove at 10.0 BB: +1.40 BB vs fold (called 36%, 54% equity when called)."*
The small line under it shows the payout model (Chip EV or ICM with its payouts), the effective stack, and how long the calculation took.

When nothing needs deciding, the banner shows a grey status instead:

| Status | When |
|---|---|
| `NO HAND` / `NO GAME STATE` | Before the first deal |
| `WAITING FOR CARDS` | Hero's hole cards haven't been entered |
| `WAITING…` | Another seat is to act (the details still show hand strength, position and stack depth) |
| `ENTER FLOP` / `ENTER TURN` / `ENTER RIVER` | It's the hero's turn but the board for this street is incomplete |
| `FOLDED`, `ALL-IN`, `ELIMINATED` | Hero has no decision left in this hand or match |
| `SHOWDOWN`, `HAND OVER` | Betting is finished; waiting for the pot to be settled or the next deal |

In a **control** session the banner shows `CONTROL SESSION` instead of the advice. The recommendation is still calculated and logged, so it can be compared with assisted play later.

### 3.2 Decision details (expand under the banner)
Every field you may see, and what it means:

| Field | Meaning |
|---|---|
| **Hand** | Hand class and its **top-X%** rank: the share of all 1,326 starting hands that are as strong or stronger (ranked by equity against a random hand) |
| **Position** | BTN, SB, BB, or BTN/SB when heads-up |
| **Effective** | The effective stack in big blinds: the smaller of the hero's chips and the biggest opponent's chips, counted from the start of the hand |
| **Nash** | Whether the hand is inside the chip-EV equilibrium (Nash) range for this exact spot and depth, e.g. *"Nash BTN push @10.0 BB: top 33% — ATs is IN"*. It's a reference point; the banner can disagree because it adapts to the actual opponents |
| **Equity vs range** | How often the hero wins (ties split) against the range the opponent(s) are modeled to have *in this situation* |
| **Shove vs fold / Call vs fold / Shove vs check / Complete vs fold** | How much better or worse each option is than the safe alternative. In BB (chip mode) or **% prize equity** (ICM mode). Positive = the option is better |
| **If shove** | How often the shove gets called, and the hero's equity when it does |
| **Made hand** (postflop) | Hero's current best five-card hand (Pair, Two pair, Flush …) |
| **Pot / SPR** | Pot in BB, and stack-to-pot ratio (hero's chips behind ÷ pot). Low SPR (≤ 1–2) means the hero is close to committed |
| **Pot odds** | The equity needed to break even on a call: call ÷ (pot + call) |
| **ICM risk premium** | Extra equity needed because busting costs more prize money than doubling up gains (ICM mode only) |

### 3.3 Guide bar, status line and table view
* **Pot · Blinds · Street · Eff**, plus `M2 · hand 7` (match number in this session, hand number in the match).
* **Guide bar** (top, full width): the steps of the hand (Deal → Hole cards → Preflop → Flop → Turn → River → Result) with the current one highlighted, and one sentence that says exactly what to do now, with the keys to press. For example: *What did Villain 1 (BTN) do? F fold · C call 20 · R raise · P all-in*, or *Your turn — best play: PUSH ALL-IN · press ↵ to play it*.
* **Table view**: opponents on top, hero at the bottom, board and pot in the middle. Each seat shows the dealer button (D), position, chips behind (and in BB), the chips bet on this street (yellow chip), the last action, and for opponents their stats: VPIP, PFR, fold-to-shove and hands seen. The **seat to act is outlined in yellow** and tagged *TO ACT*. Card slots (hero and board) are on the table; the next one to fill is outlined.
* **This hand, step by step**: every action of the current hand in plain words (*Villain 1 BTN raises to 40*), grouped by street with the board cards. Each hero action is marked *✓ followed AI* or *✗ AI said …*.
* **Clear edge / Close spot** badge on the action box: *Close spot* when the best play beats the alternative by less than 0.3 BB (chip EV) or 0.2% prize equity (ICM), so either play is reasonable.

### 3.4 Card entry
* Cards fill in order: hero's two cards, then as many board cards as the current street needs (3 on the flop, 4 on the turn, 5 on the river). The next slot to fill is outlined.
* **Keyboard:** rank (`A K Q J T 9 … 2`, or `0` for ten), then suit (`S H D C`). After a rank, the hint under the grid shows what's waiting for a suit; `Esc` cancels.
* **Corrections:** click a filled slot to empty it. The next card goes back into that slot. Tap a greyed-out card in the grid to remove it. `Backspace` removes the last card.
* The advisor won't take board cards before the betting on the previous street is finished, because a preflop decision must not "see" a flop.

### 3.5 Action panel
* **Fold / Check-Call-Limp / All-in** apply to the **seat to act**, whether that's the hero or an opponent.
* **Raise presets** change with the spot:
  * preflop, unopened or limped: 2x, 2.5x, 3x, 4x the big blind;
  * preflop, facing a raise: 2.5x, 3x, 4x the current bet;
  * postflop, no bet yet: ⅓, ½, ⅔, pot;
  * postflop, facing a bet: 2.5x, 3x, pot-size raise.

  Each preset is rounded and clamped to the legal minimum raise. A preset that would cover the stack becomes `(all-in)`.
* **Raise to** takes any custom total (Enter to apply).
* **Follow AI** (`↵` / Space) plays exactly the recommended action for the hero, including the recommended raise size. It's only enabled on the hero's turn and is hidden in control sessions.
* **Undo** (`Z`) removes the last action and replays the hand without it. Any logged decision after that point is cleared, so followed/deviated stays correct.

### 3.6 Next hand and the winner prompt
`N` does whatever is needed to get to the next deal:
* pot already settled (everyone else folded) → deals the next hand immediately;
* betting finished with a showdown, or you abandon the hand mid-way → asks **who won** (`1` `2` `3` = seat, `S` = split, `Esc` = cancel), settles the pot (uncalled bets are returned first), logs the hand, then deals.

The winner box also has an optional **Cards shown** field for each opponent still in the hand:
* **Format.** Type `AhKd`, `Ah Kd` or `A♥K♦`. A box turns red if the cards are invalid or already used, and the pot can't be settled until you fix or clear it.
* **Settling by the cards.** When the hero's cards, every shown hand and the full board are known, the box says who the cards make the winner. `Enter` (or *Settle by the cards*) then settles the pot from the real hand strengths, with side pots exact.
* **Picking a seat instead.** That seat wins every pot it was in. A side pot it wasn't in is split between the others.
* **What it's for.** The shown cards are saved with the hand and teach the AI coach what that opponent's bets meant (9.2).

Dealing rotates the button to the next player with chips, carries the stacks over, raises the blind level every *hands per level* (unless you pinned a level), and clears the cards. Opponent stats are kept. When only one player has chips left, the next `N` starts a fresh match.

### 3.7 Hand-logged bar
After each hand, a bar shows the hero's chip change, whether the hero **followed the AI** (worked out automatically from every hero decision), and the pot winner. Both can be corrected with one tap. The text underneath lists every decision, e.g. `preflop: AI PUSH ALL-IN → hero allin ✓`.

### 3.8 Table setup (collapsed)
Correct a stack, choose who gets the button next, or pin the blind level (untick *auto by hands/level*). Changes apply from the next deal, so the hand in progress stays consistent. *New match* resets all stacks to the starting stack.

---

## 4. How a recommendation is calculated

```
hand state ─► analyze() ─► preflop() or postflop() ─► one action + reason + details
                │                 │
                │                 ├─ opponent ranges   (Nash tables × that player's observed tendencies)
                │                 ├─ Monte Carlo        (random runouts, exact side pots)
                │                 └─ value function     (chips or ICM prize equity)
                └─ positions, effective stack, amount to call, hand rank
```

### 4.1 The value function: Chip EV vs ICM
Every outcome ends with a set of final stacks. The advisor turns those into a single number:

* **Chip EV** (winner-take-all): value = hero's chips. In a winner-take-all game, your chance of winning the match is exactly your share of the chips, so maximizing chips is correct.
* **ICM** (3-way payouts): value = hero's share of the prize pool under the **Malmuth-Harville** model. The chance to finish 1st is your share of the chips. The chance to finish 2nd is then calculated the same way among the remaining players, and so on. Players who bust take the last places. Payouts are set in Setup (default 80 / 10 / 10).

**Auto** mode uses ICM once the multiplier reaches *ICM from multiplier* (default ×10), and chip EV below that. The difference matters most for marginal all-ins: under ICM, busting loses more than doubling up gains, so calls get tighter.

### 4.2 Hand ranking and "top X%"
All 169 starting-hand types are ranked by their all-in equity against a random hand. This was computed once with 2,000 simulated matchups per pair of hand types (`tools/build-data.js`). "Top 15%" means the strongest hands making up 15% of all 1,326 combinations. A **range** is a "top X%" slice of that list. The last hand type at the edge gets a partial weight, so 17.3% really means 17.3%.

### 4.3 Nash push/fold tables
Precomputed with chip EV, equal stacks from 1 to 25 BB, blinds 0.5/1 and no ante, by **fictitious play**: each side repeatedly best-responds to the other's average strategy for 300 rounds.

| Table | Used for |
|---|---|
| `hu.sbPush` / `hu.bbCall` | heads-up, and 3-handed once the button has folded |
| `three.btnPush` | button open-shove range, 3-handed |
| `three.sbCall` | small blind calling a button shove |
| `three.bbCall` | big blind calling a button shove after the SB folded |
| `three.bbOver` | big blind over-calling after the button shoved and the SB called |

Example at 10 BB: heads-up SB pushes 60%, BB calls 37%. 3-handed: BTN pushes 33%, SB calls 17%, BB calls 23%, BB over-calls 11%.
Above 25 BB, the 25 BB value is shrunk smoothly: width × (25 / stack)^0.7.

### 4.4 Opponent model (`js/model.js`)
Each opponent gets a range that depends on what they have done **in this hand**:

| What the opponent did | Modeled range |
|---|---|
| Shoved first in | BTN (3-handed): `three.btnPush`; SB or heads-up: `hu.sbPush` |
| Shoved after someone limped | 55% of `hu.sbPush` |
| Called or re-shoved over an earlier all-in | the matching Nash call table (SB call / BB call / BB over-call); otherwise 85% of `hu.bbCall` |
| Went all-in only by posting a blind | any two cards |
| Raised (not all-in) | **open range**: BTN 42%, others 50% |
| Limped | **limp range**: BTN 50%, others 70% |

A raise of 60% or more of a player's chips counts as an all-in: they are committed.

**When the hero shoves**, each opponent still to act gets a **calling range**:
* hero is the BTN, first in, 3-handed → SB uses `three.sbCall`, BB uses `three.bbCall` (or `three.bbOver` if the SB called);
* the opponent is the BB and nobody else entered → `hu.bbCall`;
* anything else (re-shoving over a raise or limp) → **pot-odds mapping**: the price r = amount to call ÷ final pot is turned into the heads-up stack depth with the same price, S′ = 1 / (1 − 2r), and `hu.bbCall(S′)` is used. Example: needing 45% equity ↔ the heads-up BB at 10 BB ↔ calls 37%.
* Calling ranges are capped by what the player already showed: someone who raised with their top 42% can't call with more than that, so their calling chance = calling width ÷ 42%.
* A second player who would be over-calling uses a narrower range (Nash over-call table, or 55% of the normal calling width).

**Adapting to the player:** two multipliers from session history stretch or shrink these widths:

* **push factor** = (shoves + 1) ÷ (Nash-expected shoves + 1)
* **call factor** = (calls of shoves + 1) ÷ (Nash-expected calls + 1)

Both are clamped to 0.5–2. A player who has shoved 6 times where Nash expected 3 gets push factor (6+1)/(3+1) ≈ 1.75, so their shoving range is modeled 75% wider. The "+1" keeps the factor near 1 until there's real evidence.
Open and limp ranges are blended with the player's PFR / VPIP once they have 8+ hands: (default × 8 + observed × hands) ÷ (8 + hands).

### 4.5 Opponent tracking (`js/tracker.js`)
At the end of every hand, the preflop actions are replayed on a fresh table to know each player's exact situation when they acted. Recorded per player:

| Stat | Counted when |
|---|---|
| Hands | dealt in |
| VPIP | they put money in voluntarily preflop (call, raise, all-in; posting blinds doesn't count) |
| PFR | they raised or shoved preflop |
| Shove opportunities / shoves / Nash-expected shoves | they were first to act voluntarily with ≤ 25 BB (not from the BB); expected = the Nash push % for that position and depth |
| Faced shove / called shove / Nash-expected calls | someone else was all-in for more than they had put in; expected = the matching Nash call % |
| Fold to shove (FtS) | 1 − called ÷ faced |

Stats survive between hands, matches and reloads. *Reset opponent stats* in Setup clears them (e.g. for a new group of players).

### 4.6 Monte Carlo and side pots (`js/equity.js`)
* **Simulation:** each run deals each opponent a random hand from their range (weighted, never using cards already seen), completes the board, and scores every hand with a fast 7-card evaluator. Default 1,500 runs per scenario (*Simulations* in Setup; more runs = steadier numbers, slower).
* **Side pots:** chips are split in layers. Each layer goes to the best hand among the players who paid into it, and ties split the layer. So a short stack can only win what they matched from each opponent.
* **Equity** = average share of the pot the hero wins, ties counted as fractions.

### 4.7 The all-in evaluator: `evalAllIn()`
This is the heart of push/fold. It lists every way the hand can go after the hero shoves (or folds) and adds them up:

```
hero shoves
 ├─ opponent 1 folds ─┬─ opponent 2 folds      → hero wins the pot (no showdown)
 │                    └─ opponent 2 calls      → simulate hero vs opp 2
 └─ opponent 1 calls ─┬─ opponent 2 folds      → simulate hero vs opp 1
                      └─ opponent 2 over-calls → simulate 3-way, with side pots
```

Each branch's probability comes from the calling widths in 4.4. Each showdown branch is simulated, the final stacks go through the value function, and **EV(shove)** = Σ probability × value. Branches below 0.2% probability are skipped.
**EV(fold)** uses the same tree without the hero: if someone is already all-in, the hero's prize equity still depends on who wins between the others (matters under ICM). If nobody is all-in, the pot is assumed to go to one of the remaining players at random.
The banner's "called X%" is the chance at least one opponent calls; "Y% equity when called" is the hero's average pot share across the called branches.

**Worked example** — hero on the BTN, 10 BB each, ATs, chip EV:
P(SB folds) = 83%, P(BB folds after that) = 77%, so the shove takes the blinds 64% of the time (+1.5 BB) and gets called 36% of the time with about 54% equity. Total: **+1.40 BB better than folding → PUSH ALL-IN.** With 72o, the same tree gives about 28% equity when called → shove loses about 0.5 BB → FOLD.

### 4.8 Non-all-in continues: `continueEV()`
For calling a raise, completing the SB, or checking the BB, the advisor estimates hero equity against the range and assumes only part of it is realized (you won't always see a showdown, and you may face bets):
hero gain = realization × equity × pot after calling, with realization **0.85** (calling a raise), **0.80** (checking the BB), **0.75** (completing the SB in a 3-way pot). The result goes through the same value function, so ICM applies here too.

---

## 5. Preflop decisions: `preflop()`

The advisor first works out which spot the hero is in, in this order:

### 5.1 Facing an all-in (or a committing raise)
Compares **calling** (the hero shoves, so any opponent still to act can over-call) with **folding**, using `evalAllIn()`.
* Call is better → `CALL ALL-IN`, or `PUSH ALL-IN` if the hero has more chips and someone could still act behind (shoving isolates).
* Otherwise → `FOLD`.
The reason shows equity vs the shoving range and the price needed (~call ÷ (pot + call)).

### 5.2 Facing a raise (not all-in)
The raiser's range is their open range (4.4). Three options are compared:

| Rule (checked in order) | Result |
|---|---|
| Effective > 25 BB and hero in the top 5% | `RAISE TO` 3× the raise (value 3-bet) |
| Shove EV ≥ call EV and shove beats fold | `PUSH ALL-IN` (3-bet shove) |
| Call beats fold and effective > 10 BB | `CALL` |
| otherwise | `FOLD` |

### 5.3 Big blind with the option (limped pot, nothing to call)
| Rule | Result |
|---|---|
| ≤ 15 BB and shoving beats checking | `PUSH ALL-IN` |
| > 15 BB and hero in the top 20% | `RAISE TO` 3 BB (+1 BB per extra limper) |
| otherwise | `CHECK` |

### 5.4 Small blind after the button limped
| Rule | Result |
|---|---|
| ≤ 15 BB, shove beats completing and beats folding | `PUSH ALL-IN` |
| > 15 BB and hero in the top 15% | `RAISE TO` 4 BB (isolate) |
| completing beats folding | `CALL (COMPLETE)` |
| otherwise | `FOLD` |

### 5.5 Unopened: hero is first to put money in (BTN, or SB after the BTN folded)
Depends on the effective stack:

| Effective stack | Rule | Result |
|---|---|---|
| ≤ *Push/fold below* (default 13 BB) | shove beats fold | `PUSH ALL-IN`, else `FOLD` (pure push/fold) |
| 13–20 BB | top 8% | `RAISE` small (BTN 2x, SB 3x), hoping for a re-shove |
| | shove beats fold by > 0.15 BB (chip) or > 0 (ICM) | `PUSH ALL-IN` |
| | SB with top 60% | `LIMP` |
| | BTN with top 30% | `RAISE 2x` (steal) |
| | otherwise | `FOLD` |
| > 20 BB | BTN with top 42% | `RAISE 2x` |
| | SB with top 15% | `RAISE 3x` |
| | SB with top 65% | `LIMP` |
| | otherwise | `FOLD` |

---

## 6. Postflop decisions: `postflop()`

### 6.1 Building each opponent's range
1. **Start from the preflop story:** raised twice → top 10%. Raised once → their open range (top 14% if it was a re-raise). Called a raise → top 35%. Limped → limp range. Checked the BB → every hand, but the top 12% weighted down to 30%, since those hands would usually have raised.
2. **Narrow it street by street** using what they did on each street, sorting their possible hands by strength on that street's board:
   * **bet** (first aggression on the street) → keep the strongest 60%;
   * **raise** (after someone bet) → keep the strongest 35%;
   * **call** → drop the weakest 30%.

   Hands that fall outside keep 8% weight rather than zero, because people bluff and slowplay.
3. **Draws count as medium strength** when sorting: a flush draw counts like a pair of tens, an open-ended or double-gutshot straight draw like a pair of sixes, a gutshot like a pair of twos.

### 6.2 Facing an all-in
When an opponent is all-in, or the call would take at least 80% of the hero's remaining chips, and every opponent still in the hand is all-in or has bet more than the hero, the exact all-in evaluator runs against the narrowed ranges. (Otherwise the thresholds in 6.3 decide.) The result is `CALL ALL-IN` if it beats folding, else `FOLD`.

### 6.3 Facing a bet
Required equity = pot odds + a **margin**: +4% before the river (you won't always realize your equity), +3% in a 3-way pot, + the ICM risk premium.

| Rule | Result |
|---|---|
| equity ≥ 70% (+premium), or ≥ 55% (+premium) with SPR ≤ 2 | `PUSH ALL-IN` if the stack is ≤ 2.5× (pot + call), else `RAISE TO` 3× the bet |
| equity ≥ pot odds + margin | `CALL` |
| otherwise | `FOLD` |

### 6.4 Nobody has bet
| Rule | Result |
|---|---|
| SPR ≤ 1.2 and equity ≥ 50% (+premium) | `PUSH ALL-IN` (jam; deny equity) |
| equity ≥ 62% (+premium) | `BET ⅔ POT`, or `PUSH ALL-IN` if that bet is ≥ 60% of the stack |
| heads-up, not the river, and equity ≥ 50% (+premium) | `BET ⅓ POT` (protection / thin value) |
| heads-up on the flop, hero raised preflop, equity ≥ 35% | `BET ⅓ POT` (continuation bet) |
| otherwise | `CHECK` |

### 6.5 ICM risk premium: `riskPremium()`
ICM mode only. Take a hypothetical all-in between the hero and the biggest opponent in the hand, with the current pot in the middle. Calculate the equity needed to break even in **prize money**, and subtract the equity needed in **chips**: eff ÷ (pot + 2·eff). The difference is added to every postflop threshold above. With payouts like 50/30/20, this premium is often several percent. With 80/10/10, it's small.

---

## 7. Logging, "followed", and the Results tab

### 7.1 What gets logged
* Each time the hero is to act, the recommendation is stored as a **decision**: street, label, category, reason and EV.
* The hero's next action is matched to it by **category**: fold, check, call, raise (bets and raises count the same), or all-in. A call that puts the hero all-in matches both `CALL` and `PUSH ALL-IN`. A raise of a different size from the one recommended still counts as **followed**.
* A hand is **Followed AI** only if *every* hero decision matched. It's **Deviated** if any decision differed, and **No decision** if the hero never had to act (e.g. folded to as BB, or the hand was settled before the hero's turn). You can override the flag with one tap.
* Hands that run after the hero has busted aren't logged (opponent stats still learn from them).

### 7.2 Matches and finishing places
The hero's place is set when the hero busts (3rd if two others remain, 2nd if one remains) or when the hero is the last player with chips (1st).

### 7.3 Results metrics
| Metric | How it's computed |
|---|---|
| Match win rate vs 33.3% | wins ÷ finished matches, with a **Wilson 95% confidence interval**. Marked "significant" only when the interval excludes 1/3 |
| Pots won | share of logged hands where the hero won or split the pot |
| Net chips, BB / hand | sum of the hero's chip change; average change divided by the big blind of that hand |
| Followed vs deviated table | the same metrics split by the followed flag |
| Conditions | the same metrics for assisted (engine only), assisted + AI coach and control sessions, side by side |
| Chip-stack chart | every player's stack after each hand of the selected match. Background bands = blind levels, dashed line = starting stack, hover for exact values, *Table* for the numbers |

Match results are noisy. Compare **BB / hand** between conditions for a faster signal (see README, section 5.2).

---

## 8. Settings that change the advice

| Setting | Effect |
|---|---|
| **Auto / Chip EV / ICM** | Chooses the value function (4.1) |
| **Multiplier** and **ICM from multiplier** | In Auto, ICM is used when multiplier ≥ threshold |
| **ICM payouts %** | Prize split for 1st / 2nd / 3rd; any numbers (they're normalized) |
| **Push/fold below** | Effective stack (BB) under which first-in play is pure push/fold (5.5) |
| **Simulations** | Monte Carlo runs per scenario. 1,500 ≈ ±1.3% equity noise; 6,000 halves it at about 4× the time |
| **Hands / level** and the level picker | Blind level used, which changes every stack depth in BB |
| **Reset opponent stats** | Ranges go back to pure Nash defaults |

---

## 9. The AI coach (optional second opinion)

The coach is its own experiment condition: **assisted + AI coach** (Setup → Condition, or the **AI coach** button in the header).
* **Switching.** Switching it on or off relabels an empty session, or starts a new one if the current session already has hands, so no session mixes conditions.
* **Control sessions.** It's hidden and never called in **control** sessions.

### 9.1 What it receives
| Part | Content |
|---|---|
| Game | payout model (chip EV or ICM with payouts), multiplier, blinds, level, hand number |
| Table | each player's position, stack (chips and BB), bet on this street, status. Names are replaced by **Hero / Opponent A / Opponent B** |
| Hand | hero's cards, board, street, pot, amount to call, legal min and max raise, every action so far |
| Engine | the recommendation, its reason and every number from *Decision details* |
| Opponents | behaviour profile (9.2), push/call factors vs Nash and fold-to-shove from the tracker |

### 9.2 Behaviour profile (`js/behavior.js`)
Built from every logged hand of that player:
* **Preflop:** VPIP, PFR, and what they do when first in (limp / open-raise / open-shove, with the number of spots). Against a raise: fold / call / re-raise, with the number of raises faced.
* **Postflop:** saw-flop %, c-bet % when they were the preflop raiser, fold / call / raise when facing a bet, aggression factor ((bets + raises) ÷ calls), average bet size as % of the pot, went-to-showdown % and won-at-showdown %.
* **Recent hands:** their last 8 hands as one line each, e.g. `BTN 25bb: P:raise 2.5bb, F:bet 50% pot [showed Ks Qs = pair] → +2.0bb`.
* **Shown at showdown:** every hand where you typed their cards in the winner box. Each shown hand is rated on the final board:
  * strong: two pair or better beating the board;
  * medium: one pair of their own;
  * weak: no better than the board.

  The ratings are counted separately for hands where they bet or raised after the flop and hands where they only checked or called, and the last 10 are sent with their line. The coach is told to weigh this above frequency stats, but to treat one or two showdowns as a small sample.

The same summary appears in Setup → *Opponent tracking*.

### 9.3 How it decides
Instructions given to the model (`SYSTEM` in `js/coach.js`):
* Take the engine's numbers as correct and don't redo the maths.
* Keep the engine's action unless the opponent data gives a concrete reason to deviate. When it deviates, name the stat and its sample size.
* Treat fewer than about 15 hands on a player, or about 5 occurrences of the situation, as weak evidence.
* In close spots, let the opponents' tendencies decide.
* Answer only with a legal action. The answer is structured JSON: action, raise size, whether it agrees with the engine, confidence, a summary, a short explanation of the evidence, and a read on each opponent. The field is called `explanation`, not `reasoning`, on purpose: asking a model to write out its reasoning can trigger a refusal.

The app then checks the answer against the table's legal moves (`normalize()`):
* a raise at or above the maximum becomes an all-in;
* a raise below the minimum is raised to the minimum;
* a check facing a bet becomes a call;
* it never folds when checking is free.

### 9.4 Speed: how hard it thinks
With *Thinking: Auto*, `spotPlan()` rates the spot from the engine's own output:

| Spot | Rule | Effect |
|---|---|---|
| Obvious | preflop fold with a hand outside the top 45%, or a preflop edge ≥ 3 BB (≥ 3% prize equity) | not asked automatically (`I` asks anyway) |
| Hard | close spot (edge < 0.3 BB or < 0.2% prize equity), facing a postflop bet, or any river decision | medium effort |
| Simple | everything else | low effort |

Fast mode (Opus 5.5) is on by default and retries at standard speed after a rate limit. Acting before the answer cancels the question. See HOW-IT-WORKS.md section 6.5 for every speed measure.

### 9.5 Reading the panel
* **Action pill**, the same colours as the banner.
* **✓ agrees with the engine**, **✓ same action, different size**, or **⚠ differs from the engine (engine's play)**.
* **Confidence:** low / medium / high, as judged by the model.
* **Summary line, explanation and reads.** Use the reads for the rest of the hand too, not just this decision.
* **Follow coach** (`⇧↵`) plays it. `↵` still plays the engine.

### 9.6 Logging and cost
Each decision stores the coach's answer, its token usage and its estimated cost next to the engine's.
* **Running cost.** The session's running cost shows in the coach panel header (`≈ $0.05 · 2 q`) and on the End-session screen.
* **How it's estimated.** It uses Anthropic's list prices (`PRICES` / `costOf()` in `js/coach.js`: input, cache write, cache read and output rates, doubled in fast mode). Billed refusals count; cancelled questions don't.
* **The real bill.** The Console's Cost page is the actual charge.

**End session** (header, or Setup → Experiment session) does the per-session wrap-up in one click:
* downloads the JSON export;
* removes the API key from the browser;
* drops a hand in progress (it isn't logged);
* starts a fresh session with the same subject and condition;
* shows a summary with the Console steps left to do (delete the key, check usage).

The Results tab adds a line under *Following the AI vs deviating*. The Results tab adds a line under *Following the AI vs deviating*: how many decisions the coach answered, how often it agreed with the engine, how often the hero followed the coach when they disagreed, and BB/hand in those hands versus hands where the hero followed the engine, plus the estimated cost for the sessions in scope.

---

## 10. Limits to keep in mind

* The 3-handed Nash tables assume equal stacks and chip EV, and they estimate 3-way all-in equity from pairwise results. They are a reference and a starting point for ranges; live decisions use the simulated EV against those ranges.
* Postflop advice is rule-based: range narrowing plus equity thresholds. It isn't a solver and doesn't plan bluffs or multi-street lines.
* Opponent adjustments need a few dozen hands before they mean much; early in a session, ranges are mostly Nash.
* Simulation noise means a spot that's within about ±0.1 BB can flip between two answers. Those are genuinely close decisions.
* The AI coach is a language model: it can misjudge, and its reads are only as good as the sample behind them. Its suggestions aren't simulated. The engine's numbers remain the reference.
* **The advice is only as good as what you type.** At Spin & Go speed, typing every action by hand is hard to keep up with: in my real tests I sometimes fell behind or missed a move, and the advice for that hand was then wrong. Check the *This hand, step by step* log against the real table, and use `Z` to undo. For relaxed study, replay hands after the session.

---

## 11. Function reference

### `js/advisor.js` — decisions
| Function | What it does |
|---|---|
| `recommend(state, ctx)` | Entry point. Handles the status cases (no cards, folded, waiting, showdown …), then calls `analyze` and `preflop` / `postflop`, and returns `{action, label, category, tone, rationale, details, ev, effBB, ms}` |
| `normalizeState(raw)` | Cleans a table snapshot: parses cards, fills defaults, derives the street from the board, finds money in the pot that isn't attributed to any seat |
| `analyze(state, ctx)` | Positions, amount to call, players still to act (in order), chips at hand start, effective stack, hand class and rank, the value function, dead cards |
| `makeValue(state, ctx)` | Builds the value function: hero chips, or hero ICM share |
| `evalAllIn(A, 'shove'|'fold', specs)` | Lists the call/fold branches and simulates each showdown (4.7) |
| `shoveSpecs(A)` | For a hero shove: each opponent's calling chance and calling / over-calling range (4.4) |
| `foldSpecs(A)` | For a hero fold: the all-in players and who might still call them |
| `shoveRangeOf(A, seat)` | Modeled range of an opponent who is already all-in |
| `priorWidth(A, seat)` | Width an opponent already showed preflop (open / limp / any) |
| `committed(A, seat)` | True if the opponent is all-in or has raised ≥ 60% of their chips |
| `continueEV(A, cost, ranges, realization)` | Value of calling / checking / completing (4.8) |
| `foldEV(A)` | Value of folding now |
| `preflop(A)` | Preflop decision rules (section 5) |
| `nashNote(A)` | The "Nash … IN / OUT" detail line |
| `postflop(A)` | Postflop decision rules (section 6) |
| `preflopRangeOf(A, seat)` | Starting postflop range from preflop action (6.1) |
| `villainCombos(A, seat)` | Narrows that range street by street |
| `narrow(list, board, keep)` | Keeps the strongest share of a range on a board (the rest kept at 8% weight) |
| `strengthKey(c1, c2, board)` | Hand strength used for narrowing, with draws counted as medium pairs |
| `riskPremium(A)` | ICM extra equity requirement (6.5) |
| `evalAllInCombos(A, comboMap)` | Exact all-in EV against explicit postflop combo lists |
| `fmtEV`, `fmtMag`, `out` | Formatting and building the result object |

### `js/model.js` — ranges
| Function | What it does |
|---|---|
| `nash(key, S)` | Nash range width at stack S (interpolated; extrapolated past 25 BB) |
| `nashRange`, `inNash` | The exact Nash hand set, and whether a hand class is in it |
| `callWidthForOdds(r)` | Pot-odds → calling width mapping (4.4) |
| `positions(state)` | BTN / SB / BB labels, including heads-up |
| `openWidth`, `limpWidth` | Default open / limp ranges blended with the player's PFR / VPIP |

### `js/tracker.js` — opponent stats
| Function | What it does |
|---|---|
| `processHand(hand)` | Replays a finished hand's preflop actions and updates each player's counters (4.5) |
| `stats(name)` | Percentages plus push and call factors |
| `reset()` | Clears all stats |

### `js/equity.js` and `js/cards.js` — maths
| Function | What it does |
|---|---|
| `evalCards(cards)` | Scores the best 5-card hand from 5–7 cards as a single comparable number |
| `mcRun`, `equity` | Monte Carlo engine and equity against ranges (4.6) |
| `settle(contrib, live, score)` | Splits the pot with side pots and ties |
| `icm(stacks, payouts)` | Malmuth-Harville prize equity |
| `topRange(p)`, `classPercentile`, `makeSampler` | "Top X%" ranges, hand rank, weighted range sampling |

### `js/behavior.js` and `js/coach.js` — opponent profiles and AI coach
| Function | What it does |
|---|---|
| `Behavior.profile(hands, name, n)` | Preflop and postflop tendencies of one player from the logged hands, plus their last *n* hand lines (9.2) |
| `Behavior.summary(profile)` | One-line summary shown in Setup |
| `Behavior.madeHand(hand, name)` | What a player's shown cards made on the final board, rated strong / medium / weak (9.2) |
| `Coach.buildPayload(...)` | The anonymised spot sent to Claude (9.1) |
| `Coach.ask(payload, settings, signal)` | Calls the Messages API with the official SDK: structured JSON output, chosen model and effort, refusal fallback; cancellable when the hand moves on |
| `Coach.normalize(advice, legal)` | Fits the answer to the table's legal actions (9.3) |
| `Coach.getKey` / `setKey(key, mode)` | API key in its own storage entry: this tab only (sessionStorage, default) or this browser (localStorage). Never exported |
| `Coach.costOf(usage, model, speed)` | Estimated USD for one answer from its token usage and the list prices in `Coach.PRICES` (9.6) |
