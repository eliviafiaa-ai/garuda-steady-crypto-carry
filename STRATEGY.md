# Strategy — Garuda Steady Crypto Carry (v3)

## What the score actually rewards

The race is ranked by annualized MPPM(gamma=10) over the eight UTC
calendar-day splits of 2026-12-28T21:54Z to 2027-01-04T21:54Z (the
first and last partial), tie-break lower max drawdown, paid only above
the cash-par floor (MPPM > 0), top 50 paid. For small daily returns,
MPPM(gamma=10) is approximately 365 * (mean excess return - 4.5 *
variance): steady positive splits beat swingy ones at the same mean.

## Why v3 is more aggressive

v1 ran a quiet 1.1x diversified book. By 29 Dec the dev leaderboard
showed the top-50 line at MPPM 2.40 (+3.0% in the first splits), with
leaders running concentrated leveraged trend books and banking gains
daily. A calm book projecting +0.1-0.2% per split finishes near
MPPM 0.2-0.5 — above cash par, far below the paid line. v2 concentrated at 2.6x but its +1.35% daily lock capped the right
tail: one +2-3% split is worth roughly MPPM 0.8-1.16 alone, and
leaders bank +5-8% days near 4x gross. v3 therefore runs 3.6x gross
with wider rails — daily returns stay truncated by the rails, so the
extra gross mainly speeds reaching the upper rail. Target: roughly
+0.4-0.6% per remaining split banked, or one +2.2% trend day, with
no split worse than about -1.10%. Polling every 30 seconds keeps
rail reactions twice as fast as v2.

## The book

- **Universe**: all ten listed crypto perpetuals — BTC, ETH, SOL,
  HYPE, ZEC, XRP, NEAR, AAVE, DOGE, UNI
  (`<BASE>-PERP.HYPERLIQUID`, `asset_class: "crypto"`). Perpetuals
  only; the resting bind order never fills. Venue leverage cap 5x;
  this book runs about 3.6x gross.
- **Signal**: EMA(8)/EMA(21) trend gap plus 24h return on hourly OKX
  swap closes, divided by realized daily volatility, with a small
  funding-carry tilt (longs prefer negative funding, shorts positive).
- **Concentration**: only the top-3 positive signals are held long
  and the single strongest negative signal short; everything else
  targets zero. Single-coin cap 1.6x equity, net cap 3.6x.
- **Execution**: TWAP slicing. Orders are capped near 0.5% of equity
  with a 30-second per-coin cooldown and 30-second ticks. The venue
  fee is a flat 4.5 bps of notional and fills walk the book depth,
  so building a position in slices costs no extra fee versus one
  large market order and reduces market impact. Every race order is
  tagged `mf1.<commit8>.<n>`; the bind order is the only untagged
  one, keeping the tagged share above the 80% gate.

## Risk rails

Daily, per UTC split:

- Day P&L at or below -1.10%: flatten and park until the next UTC
  day, bounding the worst split.
- Day P&L at or above +1.20%: halve gross and keep collecting.
- Day P&L at or above +2.20%, or a give-back below 60% of an
  intraday peak of at least +1.20%: flatten and park, banking the
  split.
- Gross trims 15% from 23:35 to 00:10 UTC around each split boundary.

Weekly:

- Cumulative +4.5% or better: flatten and park for the rest of the
  race, banking a score near the paid line.
- Cumulative -2.0% or worse: halve gross, keeping a recovery path
  at half the variance.
- The book is fully flat from 21:15 UTC on the final day, well before
  the 21:54 UTC deadline reading.

## Safety

Dry-run by default (`LIVE=1` to trade), API key only from the
environment, state (order counter, day equity, peak, parked flags,
per-coin cooldowns) persisted locally outside the repository, no spot
orders, no order above the venue's 25%-of-equity cap (slices are far
below it), and gross far below the 5x leverage cap so no position
approaches a liquidation path under the daily loss rail.

## Known limits

Concentrated trend books whipsaw when the trend breaks: the daily
loss rail bounds that to about -1.10% per split, but two such splits
in a row would end the top-50 chase. Funding on crowded longs is a
drag. Eight splits is a small sample and the final paid line depends
on how many leaders blow up or keep banking; v3 trades a higher chance of a deeper red split for a real chance
at the paid places, which is what the entrant asked for.
