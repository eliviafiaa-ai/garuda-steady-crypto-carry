# Garuda Steady Crypto Carry

[![make.fun · predicted-crypto-week-02](https://make.fun/badge/predicted-crypto-week-02.svg)](https://make.fun/bounty/predicted-crypto-week-02?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)
[![rank](https://make.fun/badge/predicted-crypto-week-02/eliviafiaa-ai/garuda-steady-crypto-carry/rank.svg)](https://make.fun/bounty/predicted-crypto-week-02/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)
[![reward](https://make.fun/badge/predicted-crypto-week-02/eliviafiaa-ai/garuda-steady-crypto-carry/reward.svg)](https://make.fun/bounty/predicted-crypto-week-02?utm_source=github&utm_medium=readme&utm_campaign=predicted-crypto-week-02)

A single-name bracket bot that paper-trades live in the make.fun
**predicted-crypto-week-02** race on predicted.gg. The race allows
spot or perps; this entry uses crypto perpetuals only. Version 5
trades one coin at a time — the perpetual with the strongest
trend/momentum/carry conviction times its realized volatility —
long or short at 4.99x equity, just under the venue's 5x leverage
cap. Orders are sliced at 24.9% of equity (the venue caps one opening
order at 25%) so the position builds in minutes at a flat 4.5 bps
fee.

Scoring is annualized MPPM(gamma=10) over eight UTC calendar-day
splits, with the top 50 paid only above cash par (MPPM > 0). After
five splits the book was about -3.95% cumulative against a live
top-50 cutoff near MPPM 8.9. V4's +12% bank and -8.5% hard stop
then proved too tight: three stopped attempts hard-parked 1 Jan
near -8.8%, a split that caps final MPPM near 7.1 at gamma=10.
V5 therefore widens the bracket — bank and park the split at
+20%; stop an attempt at -2.5%, wait five minutes, re-read the
signal and re-enter up to ten attempts per split with stops
stepping by 2% to a -20.5% hard stop, and reopen loss-parked
splits for recovery attempts. There are no week rails. Everything
is flat from 21:40 UTC on the final day, ahead of the 21:54 UTC
deadline. Every race order is tagged `mf1.<commit8>.<n>` to stay
above the 80% tagged-order gate. See `STRATEGY.md` for the full
reasoning and risk budget.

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

# Selftest (single-name target, caps, bracket rails, MPPM sanity)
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
