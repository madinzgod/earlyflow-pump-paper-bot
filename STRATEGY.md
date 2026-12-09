# EarlyFlow — strategy notes

V2 of the SteadyFlow entry. The V1 bot (mature-curve momentum) measured **−0.169 SOL** on the
kit's dev window; this version was built by measuring 20 variants against that baseline with
the kit's own `grade-local` (process driver) and keeping only what measurably helped.

| variant | net PnL (SOL) | round trips | note |
|---|---|---|---|
| V1 shipped (extreme thresholds + scouts) | −0.169 | 36 | baseline, reproduced exactly |
| V1 exits → trailing stop, hold 1500 | −0.169 | 36 | identical: the outflow exit binds first |
| no main trades (scouts only) | −0.030 | 24 | scouts alone bleed ~0.030 |
| V1 entries, hold almost forever | −0.594 | 35 | patience is punished on this tape |
| graduation rider (sustained inflow, ride) | −1.406 | 49 | worst measured |
| young-curve sniper (age 60–900, share 0.35) | −0.064 | 83 | early entries: win rate 14% → 27% |
| sniper + rise ≥ 25% | −0.050 | 62 | |
| sniper + age ≤ 600 | −0.064 | 79 | no change that matters |
| sniper + net ≥ max(3.5, 50% of reserves) | **+0.015** | 54 | first positive |
| sniper + looser exits (TP 1.45, stop 0.90) | −0.182 | 83 | fast exits are protective; keep V1's |
| sniper + stake 0.2 | −0.059 | 82 | stake is cap-bound; little effect |
| sniper + net ≥ max(5, 65% of reserves) | +0.027 | 45 | tighter share filter helps |
| above + rise ≥ 25% | −0.039 | 51 | rise filter hurts on top; dropped |
| above + net ≥ max(6, 80%) | +0.001 | 38 | too tight |
| above + stake 0.2 | +0.025 | 45 | |
| above + trimmed scouts (0.012 SOL, target 21) | +0.036 | 41 | |
| above + reserves ≤ 8 SOL | −0.056 | 30 | the 8–12 SOL band matters; keep 12 |
| above + window 45 slots | −0.003 | 41 | 30-slot window is better |
| above + whale-dominance filter | +0.007 | 41 | removes good trades; dropped |
| **shipped: above + creator filter** | **+0.043** | **40** | **guardrails met, drawdown 1.2%** |
| shipped + creator peak bar 8 SOL | +0.043 | 40 | insensitive in 4–8 |
| shipped + creator peak bar 2 SOL | +0.039 | 40 | 4 is the better bar |
| shipped + buyers ≥ 10 | −0.026 | 37 | hurts; keep 8 |
| shipped + minimum scouts (0.011, target 20) | +0.042 | 41 | no gain; keep 0.012 / 21 |
| shipped + partial take-profit | +0.007 | 40 | extra fees, runners die; dropped |

Shipped configuration: entries on curves 60–900 slots old, 1–12 SOL real reserves, when the
last 30 slots show ≥ 6 buys from ≥ 8 distinct buyers, buys ≥ sells, price up ≥ 10%, and net
inflow ≥ max(5 SOL, 65% of real reserves); creators whose earlier coins on the tape all peaked
under 4 SOL of real reserves are skipped. Stake 0.1 SOL (the harness's 1%-of-reserves order
cap binds below that on small curves anyway). Exits: stop −8%, take-profit +25%, net outflow
≤ −0.25 SOL over 12 slots, or 400 slots held. Scouts: 0.012 SOL round trips on the most liquid
untouched curves, paced to 21 coins over the run's elapsed block time.

Stress check (`grade-local --stress 20` on the shipped config): median **+0.173 SOL**, 10th
percentile +0.042, 90th +0.292, **0 of 20 rebuilt windows lost money**, and the plain dev score
(+0.043) sits at the bottom of that spread.

Honest weaknesses: the dev score is small and concentrated — the best 3 coins made 66% of the
gains, without them the dev window nets −0.10 SOL, and at double fees the dev score flips to
−0.033 SOL. The 90% bootstrap interval on the dev window (−0.126 .. +0.239) straddles zero.
The final is scored on a different, live-collected 6 hours; the stress spread says the design
is not a one-window fluke, but a positive final is not guaranteed.
