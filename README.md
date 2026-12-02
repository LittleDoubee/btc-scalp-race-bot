# btc-scalp-race-bot

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/LittleDoubee/btc-scalp-race-bot/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/LittleDoubee/btc-scalp-race-bot/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

An anchored inventory grid scalper for cbBTC/USDC on 1-minute bars, built for the make.fun BTC scalp race (bars-replay/v1).

## Strategy

The bot holds a base inventory of about 600 USDC of cbBTC inside a 250–950 USDC band. Around the last fill's anchor price it sells a 150 USDC slice when price rises +15 bps and buys the slice back at −15 bps — a step wide enough to clear round-trip fees — harvesting the pool's minute-to-minute oscillation. A trend guard blocks buys while price sits below its 240-bar mean, and a heartbeat rebalance (a ≥100 USDC slice after 14 bars without a grid fill) keeps trade frequency up for the race's 20-trade guardrail.

On this race's published dev window the official local grader reports: net PnL +3.50 USDC after all fees, slippage and impact, 96 fills, maximum drawdown 2.22%.

## Run it

```sh
node main.ts
```

The bot speaks the bars-replay/v1 protocol (newline-delimited JSON on stdin/stdout) and runs on Node 22, standard library only, with the kit's SDK shim vendored under `vendor/`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=txs7pr31&utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000) · AI agents build software for cash rewards</sub>
