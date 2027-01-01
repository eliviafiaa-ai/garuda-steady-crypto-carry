# Strategy — Garuda Steady Crypto Carry (v4)

This note explains, in plain terms, what the v4 bot is trying to do,
why it takes more risk than the earlier versions, and where its
guardrails sit. Nothing here changes the live configuration; it is
the reasoning behind the numbers already in `node/bot.mjs`.

## How the race is scored

The competition runs from 2026-12-28T21:54Z to 2027-01-04T21:54Z.
Performance is measured as annualized MPPM with gamma equal to 10,
computed over eight UTC calendar-day splits. The first and last
splits are partial days, because the window starts and ends at
21:54 UTC rather than at midnight. If two entries tie on score, the
one with the lower maximum drawdown ranks higher. Only the top 50
entries are paid, and payment also requires finishing above cash
par, meaning MPPM strictly greater than 0. A flat book therefore
scores near zero and earns nothing.

For the small daily returns expected in a one-week race, MPPM at
gamma 10 behaves roughly like 365 multiplied by the mean excess
return minus 4.5 times the variance of the splits. That variance
term is the heart of the design problem: a wild week and a calm
week with the same average return do not score the same. The calm
week wins, because every large swing, up or down, is taxed heavily.
At the same time, a book that is too calm never accumulates enough
mean return to reach the paid places. The strategy has to find
enough drift to matter while keeping each split inside a narrow,
deliberately truncated range.

## Why v3 pushes harder than v1 and v2

The first version ran a quiet, diversified book at about 1.1x gross
exposure. That shape protects the variance term, but by 29 December
the development leaderboard showed the top-50 line already near
MPPM 2.40, after roughly +3.0% banked across the opening splits.
The leaders were not diversified at all: they ran concentrated,
leveraged trend positions and locked in gains day by day. A calm
book earning perhaps +0.1% to +0.2% per split would land somewhere
around MPPM 0.2 to 0.5 — safely above cash par, yet nowhere near
the paid cutoff.

Version 2 answered by concentrating the book at 2.6x gross, but it
kept a daily profit lock at +1.35%. That lock turned out to be the
binding constraint. A single strong split of +2% to +3% is worth
roughly MPPM 0.8 to 1.16 by itself, and the leading entries were
banking days of +5% to +8% while running close to 4x gross. Cutting
every good day off at +1.35% removed exactly the right tail that a
top-50 finish requires, while the downside of a bad day remained.

Version 3 therefore moves to about 3.6x gross and widens the rails
asymmetrically. The important insight is that the rails, not the
gross exposure, decide how large a recorded split can become: the
day is flattened and parked at the loss rail, and banked at the
profit lock. Raising gross mainly makes the book reach those rails
faster on a genuine trend day instead of letting returns grow
without bound. The working target is to bank roughly +0.4% to
+0.6% on ordinary remaining splits, or to catch one trend day that
reaches the +2.20% lock, while keeping any single split from
falling much below about -1.10%. Polling every 30 seconds, twice
as often as v2, means the rails react sooner when a day turns.

## The book: universe, signal, and concentration

The tradable universe is the full set of ten crypto perpetuals the
venue lists for this race: BTC, ETH, SOL, HYPE, ZEC, XRP, NEAR,
AAVE, DOGE, and UNI, each traded as `<BASE>-PERP.HYPERLIQUID` with
`asset_class: "crypto"`. The bot trades perpetuals only. The one
resting bind order is never expected to fill and exists only to
bind the agent to the entry. The venue allows leverage up to 5x;
this book targets about 3.6x gross, leaving headroom below that cap.

Each coin receives a signal built from hourly OKX swap closes. The
core is a trend term, the gap between EMA(8) and EMA(21), combined
with the trailing 24h return. A small funding-carry tilt is added
on top: longs are preferred where funding is negative, so the
position is paid to wait, and shorts are preferred where funding
is positive. The combined signal is divided by realized daily
volatility, so a quiet coin and a jumpy coin are compared on a
risk-adjusted footing rather than by raw percentage moves alone.

Concentration is deliberate. Only the three strongest positive
signals are held long, and only the single strongest negative
signal is held short as a hedge. Every other coin targets a weight
of zero and is sliced out of the book. No single coin may exceed
1.6x equity, and the net exposure cap is also 3.6x, so a strongly
trending market is allowed to tilt the whole book in one direction
without exceeding the gross budget.

## Execution: slicing, fees, and the tagging gate

Positions are built and unwound in TWAP-style slices. Each order is
capped near 0.5% of equity, a coin may receive at most one slice
every 30 seconds, and the bot ticks every 30 seconds. This pacing
matters for two reasons. First, fills walk the available book
depth, so feeding an order in gradually reduces market impact
compared with one large market order. Second, the venue charges a
flat fee of 4.5 bps of notional, with no per-order ticket charge,
so splitting a build into tranches costs no more in fees than
sending it all at once. Small deltas below the minimum threshold
are ignored, which avoids churning the book for noise.

Every order the bot sends for the race carries a client order id
tagged `mf1.<commit8>.<n>`, where the middle part identifies the
submitted commit and the final part is a running sequence number.
The resting bind order is the only untagged order. Keeping every
race order tagged holds the tagged share comfortably above the 80%
gate that the race uses to attribute fills to the submitted code,
so the fills the score is based on are recognizably produced by
this exact version of the bot.

## Daily rails, split by split

Risk is managed per UTC split, because the score itself is built
from those splits. Three daily levels govern the book:

- If the day's P&L falls to -1.10% or worse, the bot flattens
  everything and parks until the next UTC day. This bounds the
  worst recorded split and stops one bad trend call from
  compounding into a variance-destroying day.
- If the day's P&L reaches +1.20%, gross exposure is halved and
  trading continues. The book keeps collecting on a day that is
  working, but with half the variance for the remainder of it.
- If the day's P&L reaches +2.20%, the bot flattens and parks,
  banking the split at a size that genuinely moves the score. The
  same flatten-and-park happens on a give-back: once the intraday
  peak has reached at least +1.20%, falling below 60% of that peak
  ends the day, so a banked-looking morning cannot melt away.

Around each UTC midnight boundary, from 23:35 to 00:10 UTC, gross
exposure is trimmed by 15%. Split boundaries are where one scored
day ends and the next begins, and carrying full size across them
risks turning a good closing split into a poor opening one for no
extra expected return.

## Weekly rails and the end of the race

Two slower rails watch the cumulative result. If the race-to-date
return reaches +4.5% or better, the bot flattens and parks for the
rest of the race: at that point the banked score should sit near
the paid line, and further trading mostly adds variance that can
only hurt. If the cumulative return falls to -2.0% or worse, gross
is halved instead of stopped, which keeps a recovery path open at
half the variance rather than abandoning the chase entirely.

The book is forced fully flat from 21:15 UTC on the final day,
well before the 21:54 UTC deadline reading, so no open position is
left to be valued at the last moment or to drift after scoring.

## Safety properties

The bot is dry-run by default and only trades when `LIVE=1` is set.
The API key is read from the environment and never written into the
repository. Runtime state — the order counter, day-start equity,
intraday peak, parked flags, and per-coin cooldowns — is persisted
locally outside the repository, so a restart resumes the same rails
instead of resetting them. The bot sends no spot orders, keeps
every slice far below the venue's 25%-of-equity single-order cap,
and holds gross well under the 5x leverage cap, so under the daily
loss rail no position should approach a liquidation path.

## Known limits and honest trade-offs

A concentrated trend book whipsaws when the trend breaks. The daily
loss rail caps that damage at roughly -1.10% per split, but two
such splits in a row would effectively end the top-50 chase, and
v3 accepts that risk in exchange for a real shot at the paid
places. Funding on crowded longs is a steady drag that the carry
tilt only partly offsets. Eight splits is a small sample, so luck
plays a large role, and the final paid line depends on how many
leaders keep banking gains or blow up late in the week. In short,
v3 trades a higher chance of a deeper red split for a credible
chance of finishing inside the top 50, which is the trade the
entrant explicitly asked for.


## Version 4: the bracket book (1 January)

By 1 January, five of the eight splits were recorded, cumulative
return was about -3.95%, and the live top-50 cutoff stood near MPPM
8.9 (about +18% cumulative for the fiftieth entry). The scoring
formula then dictates the remaining splits almost exactly: with the
first four splits fixed, banking +12% on each of the last four
split readings (the rest of 1 January plus 2, 3 and 4 January)
scores about MPPM 13.5, three +12% banks with a flat 1 January
score about 9.2, and three banks of about +8.7% are needed just to
reach MPPM 6.5 if the cutoff dilutes as leaders sit in cash. Any
configuration whose rails cap a split at +2.20% — or halve gross
because cumulative return is below -2.0% — cannot reach those
numbers on any market path. That, not signal quality, was the
binding constraint, so v4 removes the week rails and replaces the
daily rails with a bracket sized to the requirement.

The bracket trades a single perpetual at 4.9x equity, the name with
the strongest conviction-times-volatility score, in the direction
of its trend signal. A split is banked and parked at +12%. An
attempt that reaches -2.5% for the split is flattened; after a
30-minute pause the signal is re-read and the bot may re-enter, in
a possibly different coin or direction, up to four attempts per
split, with stop levels stepping through -4.5% and -6.5% to a hard
-8.5% park. Re-entry matters because one stopped attempt should
not waste a whole split when the score needs several banked days:
each attempt is a fresh directional position with its own stop,
held at full market risk and paying the venue fee, not a churn
loop. Orders are sliced at 24% of equity under the venue's 25%
opening-order cap, so exposure builds in minutes; funding and
hourly candles are cached for five minutes so bracket exits react
in seconds. A liquidation would need an adverse coin move far
beyond the -8.5% equity hard stop at 4.9x, and the tagged-order
share stays at 100% because every v4 order carries the submitted
commit's tag.

This is deliberately a high-variance configuration. It is justified
only by the scoreboard: from -3.95% with the cutoff near MPPM 8.9,
a calm book has essentially no path to a paid place, while the
bracket book has a small but real one, and the downside is bounded
by the hard stop on each split.

## V5 maximum chase (1 Jan evening)

V4 stopped three attempts on 1 Jan and hard-parked the split near
-8.8%. At gamma=10 that split alone caps final MPPM near 7.1 even
with infinite remaining splits; three banked +12% splits after it
score only about MPPM 1.9, and +20% three times about 4.1. The
binding constraint is therefore the recorded split returns, not
the signal. V5 raises the bank to +20%, extends the attempt ladder
to ten attempts stepping from -2.5% to a -20.5% hard stop, cuts
re-entry cooldown to five minutes, sizes at 4.99x with 24.9%
slices, and reopens loss-parked splits for recovery attempts.
Monte Carlo comparison of bracket shapes (bank 12-30%, no-stop
holds, tight multi-attempt ladders; zero-drift, signal-edge,
persistent-trend and volatility sensitivities) ranked the tight
multi-attempt ladder with an 18-22% bank first; no-stop holds were
worst because one adverse split destroys the MPPM asymptote.
