# btc-scalp-race-bot

[![make.fun · btc-race-4h-20261129-1500](https://make.fun/badge/btc-race-4h-20261129-1500.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/LittleDoubee/btc-scalp-race-bot/rank.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/LittleDoubee/btc-scalp-race-bot/reward.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)

An anchored inventory grid scalper for cbBTC/USDC on 1-minute bars, built for the make.fun BTC scalp race (bars-replay/v1).

## Strategy

The bot holds a base inventory of about 650 USDC of cbBTC inside a 250–950 USDC band. Around the last fill's anchor price it sells a 125 USDC slice when price rises +10 bps and buys the slice back at −10 bps, harvesting the pool's minute-to-minute oscillation while keeping per-fill price impact small. A trend guard blocks buys while price sits below its 240-bar mean, and a heartbeat rebalance (a 100 USDC slice after 14 bars without a grid fill) keeps trade frequency up for the race's 20-trade guardrail.

On the published 24-hour dev window the official local grader reports: net PnL +4.06 USDC after all fees, slippage and impact, 112 fills, 0 rejected orders, maximum drawdown 1.38%.

## Running

The bot speaks the agent-fun/bars-replay/v1 protocol (newline-delimited JSON on stdin/stdout) and runs as `node main.ts` on Node 22, standard library only, with the kit's SDK shim vendored under `vendor/`.
