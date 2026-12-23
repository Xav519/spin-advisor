# How Spin Advisor works

**The technical guide, written so that anyone can follow it.**

This document explains everything under the hood:
* the poker maths behind every recommendation;
* how the app reads a hand and picks a play;
* what the AI coach is, where its questions go, and what it costs;
* what is stored, how results are measured, and how it all stays safe.

**How to read it.** Each idea is first explained in **plain words**, often with a small example. The exact rules and numbers follow, in tables, for readers who want them. You can skip the tables, file names and code names and still understand how it works.

> New to poker? The README explains the [basic words](README.md#2-poker-words-in-2-minutes) (blinds, fold, call, raise, all-in, flop, turn, river) and the [key ideas, with everyday examples](README.md#3-the-key-ideas-explained-simply). This guide explains how the app uses them, and everything else.

---

## Contents

1. [The big picture](#1-the-big-picture)
2. [The key ideas: how the app uses them](#2-the-key-ideas-how-the-app-uses-them)
3. [The life of one decision](#3-the-life-of-one-decision)
4. [The maths engine, step by step](#4-the-maths-engine-step-by-step)
5. [Reading the screen](#5-reading-the-screen)
6. [The AI coach: where the question goes and what comes back](#6-the-ai-coach-where-the-question-goes-and-what-comes-back)
7. [What is recorded, and where](#7-what-is-recorded-and-where)
8. [Measuring results: the statistics, explained](#8-measuring-results-the-statistics-explained)
9. [Billing, model choice and the security checklist](#9-billing-model-choice-and-the-security-checklist)
10. [Limits to keep in mind](#10-limits-to-keep-in-mind)
11. [Quick answers](#11-quick-answers)
12. [For developers: files and functions](#12-for-developers-files-and-functions)

---

## 1. The big picture

Spin Advisor is **a single web page that runs inside your browser**. There's no server behind it and nothing to install. You type in what happens at the poker table, and two independent advisers look at each of your decisions:

| | **The maths engine** | **The AI coach** (optional) |
|---|---|---|
| **In plain words** | A calculator that knows poker's rules and odds | An experienced player standing behind you, who has watched your opponents all evening |
| **What it does** | Works out the play that earns the most on average | Reads how each opponent actually plays, and says whether to adapt |
| **Where it runs** | On your computer. No internet needed | On Anthropic's servers (Claude). The only part that uses the internet |
| **How fast** | 5 to 30 thousandths of a second | Adds a wait (about 9 seconds with Opus 5.5 in fast mode with Thinking: Auto when I tried the app myself, 13 answers only; not measured for Haiku in the benchmark) |
| **Strength** | Always right *about the numbers* | Knows *about the people* |
| **Weakness** | Blind to people's habits beyond simple counts | Can be wrong; it's a language model |

**Neither adviser ever acts for you.** Nothing happens in the app until you press a key or click.

```mermaid
flowchart TB
    subgraph PC["🖥️ Your computer (your browser)"]
        YOU([You type cards and actions]) --> TABLE[Table engine<br/>applies the rules]
        TABLE --> ENGINE[Maths engine<br/>ranges, simulations, ICM]
        ENGINE --> BOX[Big coloured advice box]
        TABLE --> LOG[(Hand log<br/>saved in the browser)]
        LOG --> STATS[Opponent statistics]
        STATS --> ENGINE
        STATS --> COACH[AI coach<br/>builds an anonymous question]
        ENGINE --> COACH
    end
    COACH -- "encrypted, only on your turn,<br/>only if the coach is on" --> API[(Anthropic API<br/>Claude)]
    API -- "structured answer" --> PANEL[Purple coach panel]
```

**The real-world limit.** Every card and every action is typed by hand. My local tests (simulations only, no real people yet) showed that this can't keep up with real Spin & Go speed, and that one missed action makes the advice wrong. The test results are in the [README, section 7](README.md#7-what-testing-has-shown-so-far), and why the app deliberately doesn't read the screen is in [section 9](README.md#9-why-it-doesnt-read-the-screen-on-purpose).

---

## 2. The key ideas: how the app uses them

Each idea is explained in plain words, with everyday examples, in the [README, section 3](README.md#3-the-key-ideas-explained-simply). This section adds only what the app does with each one. Later sections refer back here.

### 2.1 Hand strength and "top X%"

* **In plain words.** Before the shared cards come, some starting hands are simply better than others: two aces beat seven-two almost always. Ignoring suits, there are **169 different kinds** of starting hand (AA, AKs, AKo… 72o), and **1,326 exact two-card combinations**.
* **How the app ranks them.** It ranked all 169 kinds once, by how often each one wins an all-in against a random hand. "**Top 15%**" means the strongest hands that together make up 15% of all 1,326 combinations. Pocket tens, for example, are in the top 2%.
* **Judging a finished hand.** At the end, the best five cards out of seven (your two plus the five shared) decide the winner. The app's evaluator turns any seven cards into a single score, so comparing two hands is just comparing two numbers. That's what makes thousands of simulated deals possible in milliseconds.

*`s` = suited (both cards the same suit), `o` = offsuit.*

### 2.2 Ranges

* Each opponent gets a range, written as "top X%". It starts from what theory says a sensible player would do (section 2.8), then is adjusted to what this opponent actually does (sections 4.3 and 4.4).
* Every action narrows it: a raise removes the weak hands, a check removes many strong ones (sections 4.2 and 4.8).

### 2.3 Equity

* Ties count as half (or a third) of a win.
* Against a *range*, your equity is your average result against every hand in it, each weighted by how likely it is. The app gets it by simulation (section 2.4).

### 2.4 Monte Carlo simulation

* **How many times.** 1,500 deals per situation by default. That takes milliseconds, and the result is accurate to about ±1.3%. More deals make it steadier but slower (*Simulations* in Setup).
* **Details.** Each deal gives each opponent a random hand *from their range* (never a card already seen on the table), completes the board, and scores everyone with the evaluator.

### 2.5 Pot odds

* **Formula:** needed equity = amount to call ÷ (pot after you call).
* The app shows it in *Why this play*. After the flop, it adds a safety margin before advising a call (section 4.8).

### 2.6 Expected value (EV) and the "big blind" ruler

* The app reports each option as a difference from the alternative: "**+1.4 BB**" means the play earns 1.4 big blinds more, on average, than the alternative.
* In prize-money mode it measures in **% of the prize pool** instead (section 2.9).

### 2.7 Effective stack and SPR

* **Effective stack:** the **smaller** of your stack and the biggest opponent's stack. The app counts it from the start of the hand, in big blinds.
* **SPR:** your chips left ÷ the size of the pot. A **low SPR** (about 1 to 2 or less) means you're close to **committed**, and the after-the-flop rules lean towards all-in (section 4.8).

### 2.8 Nash equilibrium and push/fold

* **Push/fold.** With short stacks, poker simplifies to **go all-in or fold**. The app's Nash tables cover that simplified game, for stacks from 1 to 25 BB (section 4.1). They're a safe baseline, not the most profitable play against a specific person.
* **How the app computed them: fictitious play.** Two simulated players start with some strategy. Then, again and again, each one switches to the best answer to the other's *average* past strategy. After 300 rounds they settle on the equilibrium. This ran once, offline (`tools/build-data.js`), and the results are stored in the app.

### 2.9 Chips or prize money? Chip EV vs ICM

* **Chip EV.** In a winner-take-all game, your chance of winning equals your share of all the chips, so the app simply maximises chips.
* **ICM** (Independent Chip Model, Malmuth-Harville version). When 2nd and 3rd also get paid, the app converts chip stacks into each player's expected share of the prize money:
  * your chance of finishing 1st = your share of the chips;
  * your chance of 2nd = the same reasoning among the remaining players, once someone else wins, and so on;
  * busted players take the last places.
* **The risk premium.** The README's worked example (50 / 30 / 20, needing about 57% instead of 50%) was computed with the app's own ICM function. The exact formula the engine uses is in section 4.8. With the app's default split (80 / 10 / 10), 2nd and 3rd pay the same, and the premium is almost zero.
* **Which one the app uses.** In *Auto* mode: Chip EV for small prize multipliers (winner-take-all), ICM from the multiplier set in *ICM from multiplier* (default ×10). You can also force either one in the header.

### 2.10 Side pots

* **How the app does it.** It splits the chips in layers. Each layer goes to the best hand among the players who paid into it; ties split the layer. Bets that nobody called are returned first.

### 2.11 Realised equity

* **How the app uses it.** For calls that aren't all-in, it assumes you realise 75% to 85% of your equity (section 4.6).

---

## 3. The life of one decision

What happens between "Villain 1 raised" and the advice on screen:

| # | Step | Time |
|---|---|---|
| 1 | You press `R` for the seat whose turn it is | instant |
| 2 | The **table engine** checks the raise is legal, and updates the stacks, the pot and whose turn it is | under 1 ms |
| 3 | A snapshot of the table becomes the **game state** | under 1 ms |
| 4 | It's your turn, so the **maths engine** runs: positions, effective stack, opponent ranges, simulations, best play | 5–30 ms |
| 5 | The advice box, the numbers and the guide bar update. The recommendation is recorded | instant |
| 6 | If the coach is on, the app rates the spot: obvious, simple or hard (section 6.8) | instant |
| 7 | Unless the spot is obvious, the coach's question is sent 0.12 s later | — |
| 8 | Claude answers. The app checks the answer against the legal moves and shows the purple panel | a wait (about 9 seconds with Opus 5.5 in fast mode with Thinking: Auto when I tried the app myself, 13 answers only; not measured for Haiku in the benchmark) |
| 9 | You act: `Enter` (engine), `Shift+Enter` (coach) or your own keys. If you act before the coach answers, its question is cancelled | instant |

**The engine's advice never waits for the coach.**

---

## 4. The maths engine, step by step

**In plain words:** the engine works out who could hold what, plays the hand out thousands of times for each option, and recommends the option worth the most in chips or prize money.

```mermaid
flowchart LR
    S[Game state] --> A["Analyse the spot<br/>positions, stacks,<br/>amount to call"]
    A --> R["Estimate each<br/>opponent's range"]
    R --> M["Simulate each option<br/>thousands of times"]
    M --> V["Convert results to<br/>chips or prize money"]
    V --> O["One play + a reason<br/>+ the numbers"]
```

### 4.1 Before the flop: ranges from the Nash tables

The engine stores Nash all-in ranges (section 2.8) for every stack depth from 1 to 25 BB:

| Table | Used for |
|---|---|
| `hu.sbPush` / `hu.bbCall` | Heads-up (two players), and 3-handed once the button has folded |
| `three.btnPush` | The button going all-in first, 3-handed |
| `three.sbCall` | The small blind calling a button all-in |
| `three.bbCall` | The big blind calling a button all-in after the small blind folded |
| `three.bbOver` | The big blind calling after the button went all-in **and** the small blind called |

**Example at 10 BB, 3-handed:** the button goes all-in with 33% of hands, the small blind calls with 17%, the big blind calls with 23%, and over-calls with 11%. Above 25 BB, the 25 BB width is shrunk smoothly: width × (25 ÷ stack)^0.7.

### 4.2 What each opponent might hold, given what they did

**In plain words:** each action this hand puts the opponent into a range.

| What the opponent did | The range the engine gives them |
|---|---|
| Went all-in first | The Nash all-in range for their seat and depth |
| Went all-in after someone limped | 55% of the heads-up all-in range |
| Called or re-shoved over an earlier all-in | The matching Nash calling table; otherwise 85% of the heads-up calling range |
| Went all-in only by posting a blind | Any two cards |
| Raised (not all-in) | **Opening range:** button 42%, others 50% |
| Limped (just called the big blind) | **Limp range:** button 50%, others 70% |

A raise of **60% or more** of a player's chips counts as all-in: they're committed.

**If *you* go all-in,** each opponent still to act gets a **calling range**:
* **The textbook spots** use the Nash calling tables directly (you on the button, first in; or the big blind alone against you).
* **Every other spot** uses a **pot-odds conversion.** The engine looks at the price the opponent is getting, and finds the heads-up situation with the same price. Example: needing 45% equity to call is like being the heads-up big blind at 10 BB, who calls with 37%.
* **A player can't call wider than they've already shown.** Someone who raised with their top 42% can't call with more than that.
* **A second caller** uses a narrower range (the over-call table, or 55% of the normal width).

### 4.3 Adapting to each opponent

**In plain words:** if a player goes all-in twice as often as the theory says, the engine assumes their range is wider than the theory says, and the other way round.

* **Push factor** = (their all-ins + 1) ÷ (all-ins Nash expected + 1)
* **Call factor** = (their calls of all-ins + 1) ÷ (calls Nash expected + 1)

Both are kept between 0.5× and 2×. **Example:** a player who shoved 6 times where Nash expected 3 gets (6 + 1) ÷ (3 + 1) ≈ **1.75**: their all-in range is modelled 75% wider. The "+1" keeps the factor close to 1 until there's real evidence.

Opening and limping ranges are also blended with the player's real raising and playing frequencies (PFR and VPIP, below) once they've played 8 or more hands: (default × 8 + observed × hands) ÷ (8 + hands).

### 4.4 The opponent statistics it keeps

After every hand, the app replays the preflop actions to know each player's exact situation when they acted, and counts:

| Statistic | Plain meaning |
|---|---|
| **Hands** | Hands dealt to them |
| **VPIP** ("voluntarily put money in pot") | How often they play a hand at all: call, raise or all-in. Posting a blind doesn't count |
| **PFR** ("preflop raise") | How often they raise or go all-in before the flop |
| **Shoves vs Nash** | When first to act with 25 BB or less: how often they went all-in, compared with what Nash expects for that seat and depth |
| **Calls vs Nash** | When facing someone else's all-in: how often they called, compared with Nash |
| **Fold to shove** | How often they fold when someone goes all-in |

Statistics survive between hands, matches and reloads. *Reset opponent stats* (Setup) clears them, for example for a new group of players.

### 4.5 The all-in decision tree

**In plain words:** this is the heart of short-stack play. When you consider going all-in, the engine lists **every way the hand can go**, works out how likely each one is, simulates the showdowns, and adds it all up.

```
you go all-in
 ├─ opponent 1 folds ─┬─ opponent 2 folds      → you win the blinds, no showdown
 │                    └─ opponent 2 calls      → simulate you vs opponent 2
 └─ opponent 1 calls ─┬─ opponent 2 folds      → simulate you vs opponent 1
                      └─ opponent 2 also calls → simulate all three, with side pots
```

* **Branch probabilities** come from the calling ranges (section 4.2).
* **Each showdown branch** is simulated (section 2.4), the final stacks are turned into chips or prize money (section 2.9), and **EV(all-in)** = the sum of probability × value. Branches below 0.2% are skipped.
* **EV(fold)** uses the same tree without you. If someone else is already all-in, your prize money still depends on who wins between them, which matters under ICM.
* The banner's "**called X%**" is the chance at least one opponent calls; "**Y% equity when called**" is your average share of the pot when they do.

**Worked example.** You're on the button with 10 BB each, holding A♠T♠, in winner-take-all mode.
* The small blind folds 83% of the time, and then the big blind folds 77% of the time.
* So the all-in wins the blinds outright **64%** of the time (+1.5 BB).
* It's called **36%** of the time, and then you win about **54%**.
* Total: **+1.40 BB better than folding → PUSH ALL-IN.**

With 7-2 offsuit, the same tree gives about 28% equity when called. Going all-in then loses about 0.5 BB, so the advice is **FOLD**.

### 4.6 Calls that aren't all-in

For calling a raise, completing the small blind, or checking from the big blind, the engine estimates your equity against the range and assumes you only realise part of it (section 2.11):

**your gain = realisation × equity × pot after calling**, with realisation **0.85** when calling a raise, **0.80** when checking the big blind, and **0.75** when completing the small blind into a 3-way pot. The result goes through the same chips-or-prize-money conversion, so ICM applies here too.

### 4.7 The preflop rules

The engine first works out which situation you're in, then applies the matching rule. *"Shove beats fold"* means the all-in tree of section 4.5 gives a better result than folding.

**Facing an all-in (or a committing raise).** Calling is compared with folding using the all-in tree.
* Calling is better → `CALL ALL-IN`. If you have more chips and someone could still act behind you, `PUSH ALL-IN` instead, to shut them out.
* Otherwise → `FOLD`.

**Facing a raise (not all-in).** The raiser is given their opening range. Rules, checked in order:

| Rule | Advice |
|---|---|
| Effective stack over 25 BB and your hand in the top 5% | `RAISE TO` 3× their raise (re-raise for value) |
| All-in is worth at least as much as calling, and beats folding | `PUSH ALL-IN` |
| Calling beats folding and the effective stack is over 10 BB | `CALL` |
| Otherwise | `FOLD` |

**Big blind, nobody raised (you can check for free):**

| Rule | Advice |
|---|---|
| 15 BB or less, and all-in beats checking | `PUSH ALL-IN` |
| Over 15 BB and your hand in the top 20% | `RAISE TO` 3 BB (+1 BB per extra limper) |
| Otherwise | `CHECK` |

**Small blind after the button limped:**

| Rule | Advice |
|---|---|
| 15 BB or less, and all-in beats both completing and folding | `PUSH ALL-IN` |
| Over 15 BB and your hand in the top 15% | `RAISE TO` 4 BB (to play against the limper alone) |
| Completing beats folding | `CALL (COMPLETE)` |
| Otherwise | `FOLD` |

**Nobody has entered the pot yet (you're first in, on the button or in the small blind).** It depends on the effective stack:

| Effective stack | Rule | Advice |
|---|---|---|
| Up to *Push/fold below* (default 13 BB) | All-in beats folding | `PUSH ALL-IN`, otherwise `FOLD` |
| 13 to 20 BB | Top 8% | Small `RAISE` (button 2×, small blind 3×), hoping to get re-raised |
| | All-in beats folding by more than 0.15 BB (or by anything, under ICM) | `PUSH ALL-IN` |
| | Small blind with the top 60% | `LIMP` |
| | Button with the top 30% | `RAISE 2x` (to steal the blinds) |
| | Otherwise | `FOLD` |
| Over 20 BB | Button with the top 42% | `RAISE 2x` |
| | Small blind with the top 15% | `RAISE 3x` |
| | Small blind with the top 65% | `LIMP` |
| | Otherwise | `FOLD` |

### 4.8 After the flop

**In plain words:** after the flop, the engine re-tells each opponent's story street by street, keeps only the hands that fit their actions, and compares your equity against those hands with the price you're being offered.

**Step 1: the starting range, from the preflop story.**
* Raised twice → top 10%.
* Raised once → their opening range (top 14% if it was a re-raise).
* Called a raise → top 35%.
* Limped → their limp range.
* Checked in the big blind → any hand, but the top 12% is weighted down to 30%, because they would usually have raised with those.

**Step 2: narrow it, street by street.** Their possible hands are sorted by strength on that street's board.
* **A bet** (the first bet on the street) → keep the strongest 60%.
* **A raise** (after someone bet) → keep the strongest 35%.
* **A call** → drop the weakest 30%.

Hands that fall outside keep 8% of their weight rather than zero, because people bluff and slow-play. **Draws** (hands one card away from a straight or flush) count as medium strength when sorting: a flush draw counts like a pair of tens, an open-ended straight draw like a pair of sixes, and a gutshot like a pair of twos.

**Step 3: decide.**

*Facing an all-in*, or a call that would take 80% or more of your remaining chips (when every opponent still in the hand is all-in or has bet more than you): the exact all-in tree (section 4.5) runs against the narrowed ranges. `CALL ALL-IN` if it beats folding, otherwise `FOLD`.

*Facing a bet:* the equity needed is the pot odds (section 2.5) **plus a safety margin**: +4% before the river (you won't always realise your equity), +3% in a 3-way pot, plus the ICM risk premium.

| Rule | Advice |
|---|---|
| Equity ≥ 70%, or ≥ 55% with SPR 2 or less (each + the ICM premium) | `PUSH ALL-IN` if your stack is at most 2.5× (pot + call), otherwise `RAISE TO` 3× the bet |
| Equity ≥ pot odds + margin | `CALL` |
| Otherwise | `FOLD` |

*Nobody has bet:*

| Rule | Advice |
|---|---|
| SPR 1.2 or less and equity ≥ 50% (+ premium) | `PUSH ALL-IN` (don't give free cards) |
| Equity ≥ 62% (+ premium) | `BET ⅔ POT`, or `PUSH ALL-IN` if that bet would be 60% or more of your stack |
| One opponent, not the river, equity ≥ 50% (+ premium) | `BET ⅓ POT` (protection and thin value) |
| One opponent, on the flop, you raised before the flop, equity ≥ 35% | `BET ⅓ POT` (continuation bet) |
| Otherwise | `CHECK` |

**The ICM risk premium, precisely** (ICM mode only). Imagine an all-in between you and the biggest opponent in the hand, with the current pot in the middle. The premium is the equity needed to break even in **prize money**, minus the equity needed in **chips**: effective stack ÷ (pot + 2 × effective stack). It's added to every threshold above. With payouts like 50 / 30 / 20, it's often several percent. With 80 / 10 / 10, it's small.

### 4.9 Settings that change the advice

| Setting | Effect |
|---|---|
| **Auto / Chip EV / ICM** (header) | Chips or prize money (section 2.9) |
| **Multiplier** and **ICM from multiplier** | In Auto, ICM is used when the multiplier reaches the threshold |
| **ICM payouts %** | Prize split for 1st / 2nd / 3rd (any numbers; they're scaled to 100%) |
| **Push/fold below** | Effective stack under which first-in play is pure all-in-or-fold |
| **Simulations** | Deals per situation. 1,500 ≈ ±1.3% equity noise; 6,000 halves the noise but takes about 4× as long |
| **Hands / level** and the level picker | The blind level, which changes every stack depth in BB |
| **Reset opponent stats** | Ranges go back to the pure Nash defaults |

---

## 5. Reading the screen

### 5.1 The advice box

The big coloured box shows **one** play and a one-sentence reason.

| Label | Colour | Meaning |
|---|---|---|
| `PUSH ALL-IN` | red | Go all-in (first in, re-raise, or after the flop) |
| `CALL ALL-IN` | red | Call an opponent's all-in |
| `CALL`, `LIMP`, `CALL (COMPLETE)` | blue | Call the current bet (a limp is calling the big blind before the flop) |
| `RAISE 2x (40)`, `RAISE TO 90`, `BET 59 (⅔ POT)` | green | Bet or raise to the total shown |
| `CHECK` | grey | Check |
| `FOLD` | dark grey | Fold |

* **The reason line** always names the deciding numbers, e.g. *"Profitable shove at 10.0 BB: +1.40 BB vs fold (called 36%, 54% equity when called)."*
* **The small line under it** shows the payout model, the effective stack and how long the calculation took.
* **Clear edge / Close spot.** *Close spot* means the best play beats the alternative by less than 0.3 BB (or 0.2% of the prize pool), so either play is reasonable.
* **In a control session**, the box shows `CONTROL SESSION` instead of the advice. The advice is still calculated and recorded, so it can be compared with assisted play later.

When there's nothing to decide, the box shows a grey status:

| Status | When |
|---|---|
| `NO HAND` / `NO GAME STATE` | Before the first deal |
| `WAITING FOR CARDS` | Your two cards haven't been entered |
| `WAITING…` | It's another player's turn |
| `ENTER FLOP` / `ENTER TURN` / `ENTER RIVER` | It's your turn, but the shared cards for this street are missing |
| `FOLDED`, `ALL-IN`, `ELIMINATED` | You have no decision left |
| `SHOWDOWN`, `HAND OVER` | Betting is finished; the pot is waiting to be settled |

### 5.2 "Why this play": the numbers

| Field | Meaning |
|---|---|
| **Hand** | Your hand and its **top-X%** rank (section 2.1) |
| **Position** | BTN (button), SB (small blind), BB (big blind), or BTN/SB when only two players are left |
| **Effective** | The effective stack in big blinds (section 2.7) |
| **Nash** | Whether your hand is inside the Nash range for this spot, e.g. *"Nash BTN push @10.0 BB: top 33% — ATs is IN"*. A reference only: the advice can differ, because it adapts to the actual opponents |
| **Equity vs range** | How often you win against the range the opponents are modelled to have (section 2.3) |
| **Shove vs fold**, **Call vs fold**, … | How much better (+) or worse (−) the option is than the safe alternative, in BB or % of the prize pool |
| **If shove** | How often the all-in gets called, and your equity when it does |
| **Made hand** | Your current best five-card hand (pair, two pair, flush…) |
| **Pot / SPR** | The pot in BB, and the stack-to-pot ratio (section 2.7) |
| **Pot odds** | The equity needed to call (section 2.5) |
| **ICM risk premium** | The extra equity needed because busting costs more than doubling gains (section 2.9) |

### 5.3 The rest of the Live screen

* **Guide bar** (top, full width): the stages of the hand (Deal → Hole cards → Preflop → Flop → Turn → River → Result) with the current one highlighted, and one sentence saying exactly what to do now and which keys to press.
* **Table view:** opponents at the top, you at the bottom, the shared cards and the pot in the middle. Each seat shows the dealer button (D), position, chips, the chips bet on this street, the last action, and the opponents' statistics. **The player whose turn it is gets a yellow outline** and a *TO ACT* tag.
* **This hand, step by step:** every action of the hand in plain words, grouped by street. Each of your actions is marked *✓ followed AI* or *✗ AI said …*. Check it against the real table if you think you missed something.
* **Card entry:** type the rank (`A K Q J T 9 … 2`), then the suit (`S H D C`), or click the grid. Cards fill in order: your two, then the flop, turn and river. Click a filled slot to replace it; `Backspace` removes the last card. The app won't accept the flop before the preflop betting is finished, so a preflop decision can never "see" the flop.
* **Action buttons** act for the player whose turn it is, you or an opponent: **Fold**, **Check/Call/Limp**, **All-in**, and raise presets that change with the spot:
  * before the flop, nobody raised: 2×, 2.5×, 3×, 4× the big blind;
  * before the flop, facing a raise: 2.5×, 3×, 4× the current bet;
  * after the flop, nobody bet: ⅓, ½, ⅔ or the whole pot;
  * after the flop, facing a bet: 2.5×, 3×, or a pot-sized raise.

  Presets are rounded and never below the legal minimum. One that would use your whole stack becomes *(all-in)*. **Raise to** takes any amount.
* **Follow AI** (`Enter`) plays exactly the recommended action, including its size. **Undo** (`Z`) removes the last action and replays the hand without it.

### 5.4 Ending a hand, and cards shown at showdown

`N` does whatever is needed to get to the next hand:
* **If everyone else folded,** the pot is already settled, and it deals the next hand straight away.
* **Otherwise it asks who won** (`1` `2` `3` = seat, `S` = split, `Esc` = cancel), settles the pot (returning uncalled bets first), records the hand, and deals.

**Cards shown.** The "who won" box has an optional field for each opponent still in the hand. Type the cards they showed: `AhKd`, `Ah Kd` or `A♥K♦`.
* **A box turns red** if the cards are invalid or already used, and the pot can't be settled until you fix or clear it.
* **Settle by the cards.** When your cards, every shown hand and all five shared cards are known, the box says who the cards make the winner, and `Enter` settles the pot from the real hand strengths, side pots included.
* **Picking a seat instead.** That seat wins every pot it was part of; a side pot it wasn't in is split between the others.
* **Why it matters.** Shown cards are the best evidence about an opponent: they reveal what their bets really meant. The AI coach uses them (section 6.6).

**Dealing the next hand** moves the button to the next player with chips, carries the stacks over, raises the blinds every *hands per level*, and clears the cards. Opponent statistics are kept. When only one player has chips left, the next `N` starts a new match.

### 5.5 The "Hand logged" bar

After each hand, a bar shows your chip change, whether you **followed the AI** (worked out automatically), and who won the pot. Both can be corrected with one tap. Underneath, every decision is listed, e.g. `preflop: AI PUSH ALL-IN → hero allin ✓`.

---

## 6. The AI coach: where the question goes and what comes back

### 6.1 A few words first

| Word | Plain meaning |
|---|---|
| **Claude** | Anthropic's AI model. The coach uses **Claude Opus 5.5** by default |
| **API** | A doorway that lets one program talk to another over the internet. The app asks Claude questions through Anthropic's API, not through the claude.ai chat website |
| **API key** | A long secret code, like a password, that proves the request comes from your account. Whoever has it can spend your credits |
| **Token** | The unit AI models read and write in, roughly ¾ of a word. API usage is billed per token |
| **JSON** | A simple, structured text format that programs can read reliably, like a form with named fields |
| **HTTPS** | The encrypted connection your browser uses for banking sites. Nobody in between can read the question |

### 6.2 What the coach is, and what it isn't

| It is | It isn't |
|---|---|
| One question and one answer per decision of yours | An agent: it has no tools, can't browse, and can't click |
| A second opinion shown next to the engine | A replacement for the engine (the big box stays the engine's) |
| Based on the engine's numbers plus each opponent's habits | Watching your screen or the poker site: it only knows what you typed |
| Stateless: each question stands alone | Learning over time. Its "memory" is your local hand log, summarised into each question |

It's its own experiment condition, **assisted + AI coach** (Setup → Condition, or the **AI coach** button in the header). Switching it on or off in a session that already has hands starts a new session, so no session mixes conditions. It's **never** shown or called in control sessions.

### 6.3 The journey of one question

```mermaid
sequenceDiagram
    participant You
    participant App as Spin Advisor (your browser)
    participant API as Anthropic API (api.anthropic.com)
    participant Claude
    You->>App: Your turn starts
    App->>App: Engine advice on screen (milliseconds)
    App->>App: Rate the spot. Obvious spots stop here
    App->>App: Build the question. Names become Hero, Opponent A, Opponent B
    App->>API: Encrypted request, signed with your API key
    API->>Claude: The question and the coach's fixed instructions
    Claude-->>API: An answer in a fixed JSON format
    API-->>App: The answer, plus the tokens used
    App->>App: Check it against the legal moves, estimate the cost
    App-->>You: Purple coach panel
    You->>App: Enter (engine), Shift+Enter (coach), or your own play
```

1. **It's built on your computer.** The app gathers the spot, the engine's result and the opponent profiles into one small question (about 2.5 KB of text).
2. **It's anonymised.** Real names are replaced by *Hero*, *Opponent A* and *Opponent B*. Only numbers, cards, positions and fixed labels are sent.
3. **It goes straight to Anthropic.** Your browser sends it over HTTPS **directly** to `api.anthropic.com`. There's no server of mine, or anyone else's, in between.
4. **It's billed to your key's account.** The API key identifies your Claude Console account, which pays for the question.
5. **Claude answers in a fixed format.** The answer must fill a strict JSON form: the action, the size, whether it agrees with the engine, a confidence level, a summary, an explanation and one read per opponent.
6. **The app checks it before showing it** (section 6.7), then displays the purple panel. **Nothing is played until you press a key.**

### 6.4 Exactly what is sent, and what isn't

**Sent with each question:**

| Part | Content |
|---|---|
| Game | Chips or prize money (and the payouts), the prize multiplier, the blinds, the level, the hand number |
| Table | For each seat: its label (Hero / Opponent A / Opponent B), position, stack, bet this street, status |
| Hand | Your two cards, the shared cards, the street, the pot, the amount to call, the legal minimum and maximum raise, every action so far |
| Engine | Its recommendation, its reason and all the numbers from *Why this play* |
| Opponents | Their behaviour profile (section 6.6), their all-in and call factors vs Nash, and one line for each of their last 8 hands. No names; cards only when they were shown at showdown |

The coach's fixed instructions (the "system prompt", `SYSTEM` in `js/coach.js`) are sent with every question too. They contain no personal data.

**Never sent:** real player names, the test-subject name, session notes, your other settings, the full hand log, exports, anything when the coach is off, and anything in a control session.

**On Anthropic's side,** requests are handled under Anthropic's commercial terms and the data-retention settings of your Console organisation.

<details>
<summary><b>The technical details of each request</b></summary>

* **Endpoint:** `https://api.anthropic.com/v1/messages`, called with Anthropic's **official JavaScript SDK**, bundled in `js/vendor/` and loaded only when the coach is on.
* **Model:** `claude-opus-5-5` by default; Claude Sonnet 5.5 or Claude Haiku 5.5 can be chosen in Setup.
* **Headers:**
  * `x-api-key`: your key;
  * `anthropic-version: 2026-10-21`: the API version;
  * `anthropic-beta: server-side-fallback-2026-07-01, structured-outputs-2025-12-15`: the refusal fallback and the JSON answer format;
  * `anthropic-dangerous-direct-browser-access: true`: required when a browser calls the API directly (see section 6.10);
  * the SDK's standard `X-Stainless-*` headers (SDK version, operating system, browser runtime, retry count): generic diagnostics with no personal data.
* **Refusal fallback** (`fallbacks: "default"`). If Claude's safety system declines a request, the API retries it once on a fallback model that Anthropic chooses. That should be very rare for poker analysis; the panel and the log record which model answered. Claude Haiku 5.5 has no such fallback.
* **The coach doesn't use** your claude.ai subscription, your Claude Code sign-in, or anyone else's account.
</details>

### 6.5 Which model, and why

| | Claude Opus 5.5 (default) | Claude Sonnet 5.5 | Claude Haiku 5.5 |
|---|---|---|---|
| Benchmarked in this project | not yet | not yet | yes: +0.18 BB per river decision against simulated habit bots ([README, section 7.2](README.md#72-simulation-benchmarks-does-the-advice-help-and-does-the-coach-add-anything)) |
| In general (Anthropic's description) | the most capable of the three | in between | the fastest and cheapest |
| Fast mode | yes (up to 2.5× faster answers at 2× the price) | no | no |
| Price per million tokens (input / output) | $4 / $20, or $8 / $40 in fast mode | $2 / $10 | $0.10 / $0.50 |
| Refusal fallback | yes | yes | no |
| Best for | coached sessions (the default), once it has been benchmarked | a cheaper middle option | testing the setup, benchmarks |

Whether Opus or Sonnet gives better poker reads than Haiku in this app is **not tested**. Prices per question and per match, marked measured or estimated, are in the [README, section 7.3](README.md#73-which-ai-model-for-the-coach-quality-waiting-time-and-cost).

**Keep the same model for every coached session** in an experiment, so the results compare like with like.

### 6.6 What the coach knows about each opponent

The **behaviour profiler** builds a profile of each opponent from every recorded hand. It's separate from the engine's statistics (section 4.4):

| | Engine statistics | Behaviour profile |
|---|---|---|
| Feeds | The **maths engine** | The **AI coach** |
| Measures | Before the flop only: VPIP, PFR, all-ins and calls vs Nash | Everything below |
| Effect | Stretches or shrinks ranges in the maths (0.5× to 2×) | Evidence the coach can quote: *"Opponent A folded to 7 of 9 raises"* |

**The profile contains:**
* **Before the flop:** VPIP, PFR, what they do when first in (limp, raise or all-in, with how many times), and what they do against a raise (fold, call or re-raise, with how many raises they faced).
* **After the flop:** how often they see the flop, how often they bet again after raising before the flop ("continuation bet"), what they do when someone bets (fold, call or raise), how aggressive they are ((bets + raises) ÷ calls), their average bet size as % of the pot, and how often they reach and win a showdown after seeing the flop. All-ins before the flop are counted separately, so the showdown rate can't go above 100%.
* **On the river:** how often they bet when nobody has bet yet, and how often they fold when someone bets, each with its number of occasions. River habits like bluffing too much show up most clearly here.
* **Recent hands:** their last 8 hands, one line each, e.g. `BTN 25bb: P:raise 2.5bb, F:bet 50% pot [showed Ks Qs = pair] → +2.0bb`.
* **Cards shown at showdown:** each hand you typed in the winner box is rated on the final board:
  * **strong:** two pair or better that beats the board;
  * **medium:** one pair of their own;
  * **weak:** no better than the board.

  The ratings are counted separately for hands where they **bet or raised on the river**, hands where they **bet or raised** after the flop, and hands where they only **checked or called**. Shown hands where they had no decision after the flop (usually an all-in before the flop) are counted on their own. The last 10 shown hands where they acted after the flop are sent with how they were played, plus the last 3 of the others. That's how the coach can say *"Opponent A's two river raises were both bluffs"*.

The same summary appears in Setup → *Opponent tracking*.

### 6.7 How the coach decides, and how its answer is checked

**Its instructions** (`SYSTEM` in `js/coach.js`):
* Treat the engine's numbers as correct. Don't redo the maths.
* Keep the engine's play unless the opponent data gives a **concrete reason** to change. When changing, **name the statistic and its sample size**.
* Treat fewer than about 15 hands on a player, or about 5 occurrences of a situation, as **weak evidence**.
* In close spots, let the opponents' habits decide.
* Weigh **cards shown at showdown** above percentages, but treat one or two showdowns as a small sample.
* Answer only with a legal action, in the fixed JSON format. The explanation field is deliberately called `explanation`, not `reasoning`: asking a model to write out its full reasoning can trigger a refusal.

**Then the app checks the answer** (`normalize()`), so it's always a legal move:
* a raise at or above the maximum becomes all-in;
* a raise below the minimum is raised to the minimum;
* a check when facing a bet becomes a call;
* it never folds when checking is free;
* a bet into an empty pot is labelled `BET`, a raise over a bet `RAISE TO`.

All text from the answer is displayed as plain text, so it can't inject anything into the page.

### 6.8 Built for speed

**In plain words:** the coach must never slow the table down, so it thinks hard only where it matters, and the engine's advice never waits for it.

Claude Opus 5.5 always thinks before answering. The **effort** setting controls how much, and it's the main thing that decides the wait. With *Thinking: Auto* (the default), the app rates each spot from the engine's own output first:

| Spot | How it's recognised | What happens |
|---|---|---|
| **Obvious** | A preflop fold with a hand outside the top 45%, or a preflop edge of 3 BB (3% of the prize pool) or more | Not asked automatically (press `I` to ask anyway). The answer would almost never change |
| **Simple** | Everything that's neither obvious nor hard | **Low** effort: a short, quick answer |
| **Hard** | A close spot (edge under 0.3 BB or 0.2% of the prize pool), facing a bet after the flop, or any river decision | **Medium** effort: more thinking where reads matter most |

**Other speed measures:**

| Measure | Effect |
|---|---|
| **Fast mode** (Opus 5.5 only, on by default) | Up to 2.5× faster answers at 2× the price. If fast mode is busy (rate limit) or fails, the same question is retried at standard speed straight away. ⚡ shows when fast mode answered |
| **Asks early** | The question leaves 0.12 s after your turn starts |
| **Small question** | About 2.5 KB of compact JSON |
| **Warm connection** | The SDK is loaded and a connection to the API opened as soon as the coach is switched on, so the first question doesn't pay that setup time |
| **Never blocks** | You can act at any time; acting cancels the pending question |
| **Time limit** | 45 seconds, then a clear "play on" message |

Each answer's time, effort, speed and spot rating are recorded. The Results tab shows the **median answer time**: check it after your first session. For more speed, choose *Always low*, or switch to Claude Haiku 5.5 (the fastest and cheapest, and the only model benchmarked so far).

### 6.9 Reading the coach panel, and its cost

* **Action pill**, in the same colours as the advice box.
* **✓ agrees with the engine**, **✓ same action, different size**, or **⚠ differs from the engine**.
* **Confidence:** low, medium or high, as judged by the model.
* **Summary, explanation and reads.** The reads are useful for the rest of the hand, not just this decision.
* **Follow coach** (`Shift+Enter`) plays it. `Enter` still plays the engine.

**Cost.** A question is roughly 2,000 to 3,000 tokens in, plus a few hundred to a couple of thousand tokens out (thinking included). In the coach benchmark, Haiku 5.5 cost about **$0.0015** per medium-effort question (measured). At list prices, the same questions would cost about **3 cents** on Sonnet 5.5 and about **6 cents** on Opus 5.5, or 12 cents in fast mode (estimated). Low-effort questions cost less. Skipping obvious spots removes about a third of the questions (estimated from simulated matches). Per-match estimates: [README, section 7.3](README.md#73-which-ai-model-for-the-coach-quality-waiting-time-and-cost).

**The cost meter.** Each answer's token usage is priced with Anthropic's list prices (`PRICES` in `js/coach.js`; fast mode doubles them). Refused or cut-off answers count, because they're billed; cancelled questions don't. The running total shows in the coach panel header (`≈ $0.05 · 2 q`), in Results, in the hands CSV and on the End-session screen. It's an estimate: the Console's *Cost* page is the real bill.

### 6.10 How it's kept safe

| Risk | What the app does | What you should do |
|---|---|---|
| **Someone steals the API key** | By default the key is kept **only in this tab** and forgotten when it closes. It's never written to exports, logs or the hand history. *Forget key* and *End session* remove it at once. The key field only shows its first and last characters | Use a fresh key with a short expiry, in a separate workspace with a spending cap, deleted after each session (section 9.3). Don't use the coach on a shared computer |
| **A key inside a web page** | Calling the API from a browser requires the SDK's `dangerouslyAllowBrowser` option. The name warns that any script on the same page, or a browser extension that reads pages, could read the key. This page loads **no** outside scripts: every file is local | Use a separate browser profile without extensions for the experiment, if you can. Opened as a local file in Chrome, other local pages share the same storage: serving the app on `localhost` (Setup.md, section 3) avoids that |
| **The answer does something unexpected** | It must match a strict format, is forced onto a legal move, and is shown as plain text. Nothing happens until you press `Shift+Enter` | Treat it as advice. You always act yourself |
| **Bad advice** | The instructions say: keep the engine's play unless there's evidence, quote the numbers, and treat small samples as weak | Check the numbers it quotes. Early in a session, lean on the engine |
| **Prompt injection** (hidden instructions slipped into the question) | The question contains only numbers, cards, positions and fixed labels. No free text typed by other people is sent | — |
| **Runaway cost** | At most one question per decision. Obvious spots are skipped, stale questions cancelled, 45-second time limit, never in control sessions | Set a workspace spending limit. Check usage in the Console |
| **Mixing up the experiment** | The coach only runs in *assisted + AI coach* sessions, and its advice is recorded separately from the engine's | Compare the three conditions in Results |
| **Use outside the experiment** | — | Only in private games with players who agreed. Real-time help breaks the rules of real-money poker sites |

---

## 7. What is recorded, and where

### 7.1 Storage

Everything is saved in your browser's storage, on this computer only.

| Entry | Contents | Exported? |
|---|---|---|
| `spinAdvisor.v1` | Sessions (with their condition and coach cost), matches, hands (actions, cards, cards shown, decisions, the coach's answers and token usage), opponent statistics, settings | Sessions, matches, hands and statistics go into the JSON export. Settings don't |
| `spinAdvisor.coachKey` | Your API key, only if you saved one: in this tab only (default) or in this browser | **Never** |
| `spinAdvisor.coachKeyMode` | Which of the two you chose (not secret) | No |

*Forget key* removes the key only. *Delete all data* (Setup) removes everything, as does clearing the browser's site data.

### 7.2 "Followed" or "Deviated"

* **Each time it's your turn**, the recommendation is stored as a **decision**.
* **Your next action is compared with it by type:** fold, check, call, raise (bets and raises count the same), or all-in. A call that puts you all-in matches both `CALL` and `PUSH ALL-IN`. A raise of a different size from the one recommended still counts as **followed**.
* **A hand is "Followed AI"** only if *every* decision in it matched. It's **"Deviated"** if any decision differed, and **"No decision"** if you never had to act. You can override the flag with one tap.
* **After you bust,** the remaining hands of the match aren't recorded for you, but opponent statistics still learn from them.

**Finishing places.** Your place is set when you bust (3rd if two others remain, 2nd if one remains) or when you're the last player with chips (1st).

### 7.3 End session

**End session** (header, or Setup) does the end-of-session routine in one click:
* downloads the full JSON export;
* removes the API key from the browser;
* drops a hand in progress (it isn't recorded);
* starts a fresh session with the same subject and condition;
* shows a summary, with the session's coach cost and the steps left to do in the Console.

---

## 8. Measuring results: the statistics, explained

### 8.1 The three conditions

Control, assisted, and assisted + AI coach: what the player sees in each, and what comparing them shows, is in the [README, section 7.1](README.md#71-how-it-was-tested). The app records the condition with every session, and never mixes two conditions in one session.

### 8.2 The metrics

| Metric | Plain meaning |
|---|---|
| **Match win rate vs 33.3%** | With three players, pure chance wins 1 match in 3. Doing better than 33.3% suggests skill |
| **95% confidence interval** | The range the *true* win rate very likely lies in, given how many matches were played (section 8.3) |
| **Pots won** | Share of recorded hands where you won or split the pot |
| **Net chips, BB per hand** | Your average chip gain per hand, in big blinds. Every hand counts, so it gives a signal much sooner than match wins |
| **Followed vs deviated** | The same numbers, split by whether you followed the advice |
| **Coach line** | How many decisions the coach answered and its median answer time, how often it agreed with the engine, how often you followed it when they disagreed, BB per hand when following the coach vs the engine, and the estimated cost |
| **Chip-stack chart** | Every player's stack after each hand of a match. Bands show blind levels; hover for exact values |

### 8.3 How the app judges a win rate

Luck dominates small samples: the plain explanation is in the [README, section 3.6](README.md#36-fair-splits-and-luck), and how many matches a real test needs is in [section 7.6](README.md#76-my-conclusion).

* **The method.** The app computes the 95% confidence interval (the range the true win rate very likely lies in) with the **Wilson** method. For 10 wins in 25 matches, it runs from **23.4% to 59.3%**.
* **"Significant".** The app marks a result as significant only when the whole interval sits above (or below) 33.3%. In the example above it doesn't, so the 40% proves nothing yet.

---

## 9. Billing, model choice and the security checklist

### 9.1 Can the coach run on a Claude subscription?

**Not directly.** API requests are always billed to a **Claude Console** organisation (platform.claude.com), never to a claude.ai subscription, and Claude Code's sign-in can't be used for this page.

**But some subscriptions include monthly API credits** that pay for exactly this:

| claude.ai plan | Monthly API credits |
|---|---|
| Max | $100 |
| Ultra | $200 |
| Team | $20 per Standard seat, $100 per Premium seat, pooled, up to $500 |
| Free, Pro, Enterprise | none |

**To claim them** (Max or Ultra subscriber, or a Team owner):
1. On claude.ai, open **Settings → Billing** (Team: **Organization settings → Billing**).
2. In **API credits**, link the Console organisation you'll use for the coach.
3. Accept the terms. You must be an Admin or Billing member of that Console organisation.

**Good to know:**
* New subscribers can claim after 7 days.
* A plan links to **one** organisation, and only support can change it later.
* Credits arrive each billing cycle, don't roll over, and don't pay for Claude Code.
* When they run out, API calls stop unless the organisation has bought credits. They're never charged to your plan.
* They appear under **Promotional credits** on the Console *Billing* page.

### 9.2 Recommended model settings

* **Real sessions:** Claude Opus 5.5 with *Thinking: Auto*, fast mode and *skip obvious spots* (the defaults). Opus is Anthropic's most capable model of the three, but only Haiku has been benchmarked here, so whether Opus gives better reads in this app is not tested. Running the coach benchmark on Opus first is the honest next step (about $17 to $19, estimated).
* **Testing the setup:** Claude Haiku 5.5.
* **If it feels slow:** check the median answer time in Results after the first session. Try *Always low* first, then Claude Sonnet 5.5.

### 9.3 Security checklist

**Once, before the experiment** (in the Claude Console):
1. **Create a workspace** for it, e.g. "Spin Advisor" (*Settings → Workspaces → Create workspace*; organisation admins only).
2. **Set its monthly spending limit** (*Spending → Spend limits → Workspace limits*), and optionally an email alert. Even a leaked key can then only spend that much.
3. *(Optional)* **Lower its rate limits** (*Spending → Rate limits*).

**Before each session:**
1. **Create a fresh key** at platform.claude.com/keys/api-keys:
   * linked account: *yourself* (a personal key);
   * scope: the Spin Advisor workspace;
   * expiry: **3 hours** or **1 day**. An expired key stops working by itself, and the expiry can't be extended.
2. Paste it in **Setup → AI coach**, and leave **Remember key** on *Only in this tab*.
3. Press **Test**.
4. If you can, use a separate browser profile with no extensions.

**After each session:**
1. Press **End session** (section 7.3).
2. In the Console *API keys* page, **Delete** the key (permanent) or **Disable** it (reversible). With a short expiry it dies anyway, but deleting it is cleanest.
3. Check the Console *Usage / Cost* page for the workspace. It should roughly match the app's estimate.

**If you think a key leaked:** delete it in the Console straight away. The spending limit caps any damage.

**When the experiment ends:** delete any remaining keys. Optionally archive the workspace: that's permanent and disables every key in it within seconds.

---

## 10. Limits to keep in mind

The main limits (manual entry, approximate 3-player tables, rule-based play after the flop, opponent profiles that need time, a coach that can be wrong) are listed in the [README, section 18](README.md#18-limitations-credits-and-licence). The technical details behind them:

* **Missed or mistyped actions.** Check *This hand, step by step* against the real table, and use `Z` to undo. For relaxed study, replay hands after the session.
* **The 3-player Nash tables.** They assume equal stacks and Chip EV, and estimate 3-way all-ins from 2-way results. They're a starting point for ranges; live advice comes from the simulations.
* **After the flop.** The engine follows the rules of section 4.8, not a full game-theory solver. It doesn't plan bluffs or multi-street lines, and it narrows every opponent's range the same way, whatever their habits. The coach benchmark measured how much that leaves on the table ([README, section 8.3](README.md#83-the-engines-blind-spots-after-the-flop)).
* **Opponent adjustments.** Early in a session, ranges are mostly Nash, because the push and call factors start close to 1 (section 4.3).
* **Simulation noise.** A spot within about ±0.1 BB can flip between two answers. Those are genuinely close decisions.
* **The AI coach.** Its reads are only as good as the sample behind them, and its suggestions aren't simulated. The engine's numbers remain the reference. It has been benchmarked with Haiku only, on river decisions, after 4,000 hands of history per opponent ([README, section 7.2](README.md#72-simulation-benchmarks-does-the-advice-help-and-does-the-coach-add-anything)).

---

## 11. Quick answers

* **Does the engine need the internet?** No. Only the coach does.
* **Does the coach see my screen or the poker site?** No. Only the spot you typed, anonymised.
* **Can the coach act or change anything?** No. It returns one suggestion; only your key press plays it.
* **Does the coach change the engine's numbers?** No. They're independent, so they can be compared.
* **Where does the question go?** Straight from your browser to `api.anthropic.com`, encrypted. No other server is involved.
* **Whose account pays?** The Console organisation of the API key you pasted.
* **Does Claude remember earlier hands?** Not by itself. Each question includes statistics and recent hand lines, computed on your computer from your log.
* **What if the coach is slow or fails?** Nothing breaks. The engine's advice is already on screen. Errors show in the panel, and `I` asks again.

---

## 12. For developers: files and functions

The overview (no framework, no build step, no server) and the short file list are in the [README, section 17](README.md#17-under-the-hood-for-developers). All scripts share one `SA` namespace, which is why the page even works straight from disk.

### 12.1 Files

| File | Role | Network? |
|---|---|---|
| `index.html` | The page: layout, buttons, help card | No |
| `css/app.css` | Look and layout (1, 2 or 3 columns depending on screen width) | No |
| `js/app.js` | The controller: turns keys into table actions, asks the engine, draws the screen, records hands, runs Results, decides when to ask the coach | Only through `coach.js` |
| `js/table.js` | Poker rules: blinds, whose turn, legal bets, minimum raises, all-ins, side pots, returning uncalled bets | No |
| `js/cards.js` | Cards, the 7-card evaluator, the 169 starting-hand kinds, "top X%" ranges | No |
| `js/equity.js` | Monte Carlo simulation, side-pot settlement, ICM | No |
| `js/data.js` | Precomputed hand rankings and Nash tables (generated by `tools/build-data.js`) | No |
| `js/model.js` | Opponent ranges: Nash widths adjusted by observed habits | No |
| `js/tracker.js` | Preflop statistics per opponent (feeds the engine) | No |
| `js/advisor.js` | **The maths engine**: one recommendation, its reason and its numbers | No |
| `js/behavior.js` | Behaviour profiles per opponent (feeds the coach) | No |
| `js/coach.js` | **The AI coach**: builds the anonymous question, calls Claude, checks the answer, estimates the cost | **Yes** (Anthropic API only) |
| `js/vendor/anthropic-sdk.js` | Anthropic's official JavaScript SDK in one file (MIT licence next to it). Loaded only when the coach is on | Used by `coach.js` |
| `js/store.js` | Saving, JSON/CSV export and import | No |
| `js/chart.js` | The chip-stack chart | No |
| `tools/build-data.js` | Regenerates `js/data.js` (`node tools/build-data.js 2000`, about 30 s) | No |
| `tools/test-engine.js` | 22 engine checks (`node tools/test-engine.js` → `all passed`) | No |
| `tools/sim-core.js` | Shared simulation code for the benchmarks: plays whole 3-player matches in Node with the app's own table rules and engine, the bots, duplicate deals and the 95% range formulas | No |
| `tools/benchmark.js` | Engine benchmark: the engine against simple bots. Writes `docs/benchmark-results.md` | No |
| `tools/advice-benchmark.js` | Advice benchmark: simulated weak players following the advice 0% to 100% of the time. Writes `docs/advice-benchmark-results.md` | No |
| `tools/coach-benchmark.js` | Coach benchmark: engine alone vs engine + coach vs a perfect player, on river spots against four bot types. Free checks (`--check`, `--offline`, `--estimate`); the paid run reads the key only from `ANTHROPIC_API_KEY`. Writes `docs/coach-benchmark-results.md` | **Only in the paid run** (Anthropic API) |
| `docs/` | Benchmark results and screenshots | No |

<details>
<summary><b>Function reference</b></summary>

**`js/advisor.js`: decisions**

| Function | What it does |
|---|---|
| `recommend(state, ctx)` | Entry point. Handles the status cases, then runs `analyze` and `preflop` / `postflop`. Returns `{action, label, category, tone, rationale, details, ev, effBB, ms}` |
| `normalizeState(raw)` | Cleans a table snapshot: parses cards, fills defaults, derives the street, finds unattributed money in the pot |
| `analyze(state, ctx)` | Positions, amount to call, players still to act, starting chips, effective stack, hand class and rank, value function, dead cards |
| `makeValue(state, ctx)` | The value function: hero chips, or hero ICM share (section 2.9) |
| `evalAllIn(A, 'shove'/'fold', specs)` | The all-in decision tree (section 4.5) |
| `shoveSpecs(A)` / `foldSpecs(A)` | Each opponent's calling chance and range if the hero shoves / the all-in players if the hero folds |
| `shoveRangeOf(A, seat)` | Range of an opponent who's already all-in |
| `priorWidth(A, seat)` | Width an opponent already showed preflop |
| `committed(A, seat)` | All-in, or raised 60% or more of their chips |
| `continueEV(A, cost, ranges, realization)` | Value of calling, checking or completing (section 4.6) |
| `foldEV(A)` | Value of folding now |
| `preflop(A)` / `postflop(A)` | The rules of sections 4.7 and 4.8 |
| `nashNote(A)` | The "Nash … IN / OUT" line |
| `preflopRangeOf(A, seat)`, `villainCombos(A, seat)`, `narrow(list, board, keep)` | Postflop ranges: the starting range, then narrowing street by street |
| `strengthKey(c1, c2, board)` | Hand strength for narrowing, with draws counted as medium pairs |
| `riskPremium(A)` | The ICM risk premium (section 4.8) |
| `evalAllInCombos(A, comboMap)` | Exact all-in EV against explicit postflop hand lists |

**`js/model.js`: ranges** — `nash(key, S)` (Nash width at stack S, interpolated), `nashRange` / `inNash` (the exact Nash hand set), `callWidthForOdds(r)` (pot-odds conversion), `positions(state)`, `openWidth` / `limpWidth` (default ranges blended with PFR / VPIP).

**`js/tracker.js`: opponent statistics** — `processHand(hand)` (replays a finished hand and updates the counters), `stats(name)` (percentages and push / call factors), `reset()`.

**`js/equity.js` and `js/cards.js`: maths** — `evalCards(cards)` (best 5-card hand as one number), `mcRun` / `equity` (Monte Carlo), `settle(contrib, live, score)` (side pots and ties), `icm(stacks, payouts)` (Malmuth-Harville), `topRange(p)` / `classPercentile` / `makeSampler` (ranges, hand rank, weighted sampling).

**`js/behavior.js` and `js/coach.js`: profiles and AI coach**

| Function | What it does |
|---|---|
| `Behavior.profile(hands, name, n)` | One player's preflop and postflop habits, plus their last *n* hand lines |
| `Behavior.summary(profile)` | The one-line summary shown in Setup |
| `Behavior.madeHand(hand, name)` | What a player's shown cards made on the final board: strong / medium / weak |
| `Coach.spotPlan(...)` | Rates the spot: obvious, simple or hard (section 6.8) |
| `Coach.buildPayload(...)` | The anonymised question (section 6.4) |
| `Coach.ask(payload, settings, signal)` | Calls the Messages API with the official SDK: structured output, model, effort, fast mode, refusal fallback; cancellable |
| `Coach.normalize(advice, legal)` | Forces the answer onto a legal move (section 6.7) |
| `Coach.getKey` / `setKey(key, mode)` | The API key, in this tab only (default) or this browser. Never exported |
| `Coach.costOf(usage, model, speed)` | Estimated cost of one answer from its token usage and `Coach.PRICES` |
</details>
