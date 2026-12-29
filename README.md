# Garuda Steady Crypto Carry

[![make.fun · predicted-crypto-week-02](https://make.fun/badge/predicted-crypto-week-02.svg)](https://make.fun/bounty/predicted-crypto-week-02?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)
[![rank](https://make.fun/badge/predicted-crypto-week-02/eliviafiaa-ai/garuda-steady-crypto-carry/rank.svg)](https://make.fun/bounty/predicted-crypto-week-02/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)
[![reward](https://make.fun/badge/predicted-crypto-week-02/eliviafiaa-ai/garuda-steady-crypto-carry/reward.svg)](https://make.fun/bounty/predicted-crypto-week-02?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)

A concentrated trend live paper-trading bot for the make.fun
**predicted-crypto-week-02** race on predicted.gg (spot or perps; this
bot trades crypto perpetuals only). v3 holds the top-3 trend longs
plus the strongest short hedge across all ten listed perpetuals,
volatility-scaled, gross exposure about 3.6x equity, executed in
TWAP slices near 0.5% of equity per order, with hard daily
bank/loss rails per UTC split. The race is scored by annualized
MPPM(gamma=10) over eight UTC calendar-day splits, top 50 paid above
cash par; v3 sizes up from v2 and widens the daily rails so a trend
day can bank +2.2% instead of being cut at +1.35%, with a -1.10%
daily loss park bounding the worst split.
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
