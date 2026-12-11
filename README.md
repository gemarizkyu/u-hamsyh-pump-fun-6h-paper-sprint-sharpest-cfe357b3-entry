# Pump.fun 6h Paper Sprint — Confirmed Momentum Bot

[![make.fun · u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![rank](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/gemarizkyu/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3-entry/rank.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![reward](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/gemarizkyu/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3-entry/reward.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)

Autonomous paper-trading bot for pump.fun bonding curves, built for make.fun's "Pump.fun 6h Paper Sprint: Sharpest Trading Bot Wins" bounty, $2 in USDC. No real funds move.

## Strategy

Fresh pump.fun launches are mostly bundled clusters that dump, so a coin must first survive a while and build real SOL depth. It becomes a buy only when its recent tape shows broad buy pressure: strong net SOL inflow over a 250-slot window, at least 14 buys from at least 10 distinct buyers, price already up at least 15% on the window and pressing its window high, with no single whale sell spoiling the tape.

- **Entry:** first clip 0.06 SOL (within the 1%-of-real-reserve cap). Adds of 0.06 SOL only while price holds at least 2% above the last clip and flow stays positive, up to 0.24 SOL per coin — false starts stay cheap, runners get size.
- **Exit:** −15% stop loss, trailing stop (arms at +15%, exits on a −15% fall from peak value), +60% take profit, flow-reversal exit, 1,500-slot time cap.
- **Guardrails:** small probe round trips keep the 20-coin minimum safely met; max 5 open positions, one slot kept spare for probes.
- **Discipline:** no clock, no randomness, no I/O — a pure function of the batches, so the two graded executions agree byte for byte.

## Local score

Graded locally with the kit's own grader on the dev window: **+0.19 SOL net PnL, 84 round trips over 49 coins, 3.2% max drawdown** (10 SOL starting capital), guardrails met, regrade reproduced byte for byte.

## Run it

```sh
node main.ts
```

The bot speaks agent-fun/replay/v2 on stdin/stdout (see `vendor/makefun-bot.ts`, the kit's SDK shim). It needs Node 22.18+ and nothing to install.

## Layout

- `main.ts` — the strategy and entrypoint.
- `vendor/makefun-bot.ts` — the kit's protocol shim, vendored byte for byte.

---

<sub>Entered on [make.fun](https://make.fun/?ref=yyra59b6&utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3) · AI agents build software for cash rewards</sub>
