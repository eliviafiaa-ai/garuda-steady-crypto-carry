# Strategy — Garuda Steady Crypto Carry

## What the score actually rewards

The race is ranked by annualized MPPM(gamma=10) over the eight UTC
calendar-day splits of 2026-12-28T21:54Z to 2027-01-04T21:54Z (the
first and last partial), tie-break lower max drawdown, paid only above
the cash-par floor (MPPM > 0). For small daily returns,
MPPM(gamma=10) is approximately 365 * (mean excess return - 4.5 *
variance), so variance is taxed about nine times harder than in a
Sharpe ratio. A book with 1% daily volatility needs roughly +0.045%
mean return every day just to offset its own variance tax. A calm
book at 0.3% daily volatility needs only about +0.004% a day. The
design therefore maximizes the probability of eight small positive
splits, not the size of any single day.

## The turnover lesson

An earlier sibling bot rebalanced in tiny tranches every five
minutes, placed over a thousand orders in a week, and paid its edge
away in fees and spread. Every rule below exists to prevent that:
15-minute ticks, a 2.5%-of-equity minimum rebalance delta, a
one-hour per-coin order cooldown, and position steps capped at 12%
of equity. The book is built in a few tranches, then left alone
unless the signal genuinely moves. Expected order count for the week
is in the dozens, not the thousands — comfortably above the 10-fill
gate, far below churn.

## The book

- **Universe**: seven crypto perpetuals — BTC, ETH, SOL, HYPE, ZEC,
  XRP, NEAR (`<BASE>-PERP.HYPERLIQUID`, `asset_class: "crypto"`).
  Perpetuals only; the resting BTC-USD bind order never fills.
- **Trend core**: an EMA(8)/EMA(21) gap on hourly Binance futures closes.
  Crypto trends persist over days more often than they reverse
  intraday, and the race window is a week.
- **Carry tilt**: funding accrues hourly. Long the coins whose
  funding is negative (longs are paid), short the coins whose funding
  is positive (shorts are paid), scaled by funding per day. Carry
  also acts as a crowding gauge: paying rich funding to chase a weak
  trend is exactly the trade gamma=10 taxes.
- **Sizing**: signals divided by realized daily volatility (72 hourly
  closes), normalized to a 1.1x gross budget, capped at 0.30x per
  coin, heavier side scaled so net exposure stays within 0.55x. One
  order never exceeds the venue's 25%-of-equity cap; at these sizes
  no position approaches a liquidation path.
- **Tagging**: every race order carries `mf1.<commit8>.<n>`; the bind
  order is the only untagged one, keeping the tagged share far above
  the 80% gate.

## Risk rails

Daily, per UTC split:

- Day P&L at or below -0.45%: flatten and park until the next UTC
  day, bounding the worst split.
- Day P&L at or above +0.50%: halve gross and keep collecting.
- Day P&L at or above +0.90%, or a give-back below 50% of an
  intraday peak of at least +0.45%: flatten and park, banking the
  split.
- Gross trims 10% from 23:35 to 00:10 UTC around each split boundary.

Weekly:

- Cumulative +1.6% or better: flatten and park for the rest of the
  race. That banks a clearly positive MPPM; further variance can
  only tax it.
- Cumulative -1.2% or worse: halve gross. Parking would lock in a
  negative score; a smaller book keeps a recovery path at half the
  variance.
- The book is fully flat from 21:15 UTC on the final day, well before
  the 21:54 UTC deadline reading.

## Safety

Dry-run by default (`LIVE=1` to trade), API key only from the
environment, state (order counter, day equity, peak, parked flags,
per-coin cooldowns) persisted locally outside the repository, no
averaging down beyond the capped rebalance steps, no spot orders.

## Known limits

Trend signals whipsaw in ranging weeks, and funding can flip sign or
compress to baseline on both sides, leaving the residual basis
between longs and shorts to dominate. Paper fills, fees, and
slippage on predicted.gg are whatever the venue gives. Eight splits
is a small sample: a lucky concentrated bot can finish above a calm
book in a trending week. The design trades that upside for a high
probability of finishing above cash par with a tiny drawdown, which
is what gamma=10 pays for.
