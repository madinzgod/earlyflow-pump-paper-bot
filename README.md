# EarlyFlow Pump Paper Bot

[![make.fun](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/madinzgod/earlyflow-pump-paper-bot/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/madinzgod/earlyflow-pump-paper-bot/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)

Entry for make.fun's "Pump.fun 6H Paper Bot Sprint" bounty: a deterministic paper-trading bot for the `pumpfun-replay` harness. `main.ts` runs the strategy in `strategy.ts` on the kit's vendored SDK (`vendor/makefun-bot.ts`). The strategy enters young curves (1–15 minutes old) whose first 30 slots show a net inflow of at least 65% of the curve's real reserves and at least 5 SOL from at least 8 distinct buyers, skips coins by creators whose earlier launches on the tape all peaked under 4 SOL of real reserves, exits fast (stop −8%, take-profit +25%, outflow or 400-slot limit), and runs tiny scout round trips on a block-time pace to keep the coverage bar (round trips of at least 0.01 SOL on at least 20 coins) met however quiet the main signal is.
