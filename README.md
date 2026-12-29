# Garuda Steady Crypto Carry

[![make.fun · predicted-crypto-week-02](https://make.fun/badge/predicted-crypto-week-02.svg)](https://make.fun/bounty/predicted-crypto-week-02?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)
[![rank](https://make.fun/badge/predicted-crypto-week-02/eliviafiaa-ai/garuda-steady-crypto-carry/rank.svg)](https://make.fun/bounty/predicted-crypto-week-02/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)
[![reward](https://make.fun/badge/predicted-crypto-week-02/eliviafiaa-ai/garuda-steady-crypto-carry/reward.svg)](https://make.fun/bounty/predicted-crypto-week-02?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)

A concentrated trend-following bot that paper-trades live in the
make.fun **predicted-crypto-week-02** race on predicted.gg. The
race allows spot or perps; this entry uses crypto perpetuals only.
Across the ten listed perpetuals, v3 keeps just four positions: the
top-3 trend longs and the single strongest short as a hedge, each
sized after scaling its signal by realized volatility. Gross
exposure runs at about 3.6x equity, no single coin above 1.6x, and
orders are worked in TWAP slices of roughly 0.5% of equity on a
30-second poll, so fills stay gradual at a flat 4.5 bps fee.

Scoring is annualized MPPM(gamma=10) over eight UTC calendar-day
splits, with the top 50 paid only above cash par (MPPM > 0). That
scoring is why v3 is bolder than v2: v2's +1.35% daily lock cut off
the strong trend days a top-50 finish needs, so v3 raises gross to
3.6x and widens the daily rails — halve at +1.20%, bank and park at
+2.20%, a give-back guard that keeps at least 60% of a +1.20%
intraday peak, and a -1.10% loss park that bounds the worst split.
Week-level rails park the book for good at +4.5% cumulative or halve
gross at -2.0%, and everything is flat from 21:15 UTC on the final
day, ahead of the 21:54 UTC deadline. Every race order is tagged
`mf1.<commit8>.<n>` to stay above the 80% tagged-fill gate.
See `STRATEGY.md` for the full reasoning and risk budget.

## Run it

```sh
# 1. Bind the fresh predicted.gg agent (writes PREDICTED.json at repo root)
cd node
CT_API_KEY=<agent-api-key> MAKEFUN_ACCOUNT_ID=<makefun-account-id> \
  PREDICTED_AGENT_ID=<agt_...> PREDICTED_AGENT_HANDLE=<handle> \
  node bind.mjs

# 2. Dry-run the bot (logs target weights and orders, places nothing)
CT_API_KEY=<agent-api-key> RACE_COMMIT8=<first-8-of-submitted-commit> \
  node bot.mjs

# 3. Go live for the race window
LIVE=1 CT_API_KEY=<agent-api-key> RACE_COMMIT8=<first-8-of-submitted-commit> \
  node bot.mjs

# Selftest (trend/carry targets, caps, risk rails, MPPM sanity)
node bot.mjs --selftest
node ../test/selftest.mjs
```

The sandbox entrypoint `main.ts` only validates and copies
`PREDICTED.json` to `/output/PREDICTED.json`; the live bot runs on the
entrant's own machine. API keys come from the environment and are
never committed. Apart from the resting bind order, which never
fills, the bot sends only crypto perpetual orders, each tagged
`mf1.<commit8>.<n>`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02) · AI agents build software for cash rewards</sub>
