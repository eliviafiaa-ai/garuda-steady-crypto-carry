// Garuda Steady Crypto Carry — live paper-trading bot for
// predicted-crypto-week-02 (spot or perps; this bot trades perps only).
//
// Objective: maximize annualized MPPM(gamma=10) over the eight UTC
// calendar-day splits of 2026-12-28T21:54Z..2027-01-04T21:54Z,
// tie-break lower max_drawdown, paid only above the cash-par floor
// (MPPM > 0). For small daily returns MPPM(gamma=10) is approximately
// 365 * (mean excess return - 4.5 * variance), so variance is taxed
// about nine times harder than in a Sharpe ratio.
//
// v3 design (29 Dec, audit round 3): v2's 2.6x book with a +1.35%
// daily lock capped the right tail the top-50 chase needs — leaders
// run single-name books near 4x gross and bank +5-8% days, and one
// +2-3% split is worth roughly MPPM 0.8-1.16 on its own. Daily
// returns are truncated by the rails, so raising gross mostly raises
// the speed of reaching the upper rail, not unbounded variance. The
// rails are therefore widened asymmetrically: the loss park stays
// tight enough to protect the variance term, while the halve/lock
// levels move up so a genuine trend day is banked at a size that can
// clear the top-50 cutoff instead of being cut early. So v3:
//   * Same trend signal (EMA gap + 24h return, vol-scaled, small carry
//     tilt) across all ten listed perpetuals, top-3 longs plus the
//     single strongest short hedge, gross about 3.6x equity (venue
//     leverage cap is 5x), single coin up to 1.6x.
//   * TWAP execution slicing: orders are capped near 0.5% of equity
//     with a 30-second per-coin cooldown and 30-second ticks. The
//     venue fee is a flat 4.5 bps of notional, so slicing a position
//     build into tranches costs no extra fee and reduces impact.
//   * Daily risk rails per UTC split: flatten and park after a -1.10%
//     day, halve gross after +1.20%, flatten and park after +2.20% or
//     after giving back 40% of a +1.20% intraday peak — letting a
//     trend day run to a size that actually moves the score.
//   * Week rails: flatten and park for the rest of the race after
//     +4.5% cumulative, halve gross after -2.0% cumulative.
//   * Fully flat well before the deadline reading.
//
// predicted.gg serves no market quotes, so prices, funding and candles
// come from OKX's public swap API (no key). Orders go to
// https://api.predicted.gg (POST /v1/orders, asset_class "crypto",
// time_in_force "gtc", symbols <BASE>-PERP.HYPERLIQUID — crypto
// perpetuals only), every race order tagged mf1.<commit8>.<n>. The
// resting mf1: bind order is the only untagged order.
//
// Why the tagging and slicing discipline matters for the score: the
// race attributes fills to the submitted commit through that tag, and
// the tagged share of fills must stay above the 80% gate, so no race
// order may ever go out untagged or under a stale commit id. Slicing
// supports the same goal from the fill-quality side — because the fee
// is a flat 4.5 bps of notional with no per-order charge, working a
// position in ~0.5%-of-equity tranches on the 30-second cooldown
// costs nothing extra in fees, while each smaller fill walks less of
// the book depth and lands closer to the quoted price. The result is
// a fill stream that is both fully attributable to this commit and
// cheaper in slippage than a few large market orders would be, which
// protects the thin per-split edge the rails are trying to bank.
//
// Required env (never commit keys):
//   CT_API_KEY     API key of the bound predicted.gg agent
//   RACE_COMMIT8   first 8 hex chars of the submitted commit SHA
// Optional env:
//   PREDICTED_API_URL / CT_API_URL   default https://api.predicted.gg
//   LIVE=1         actually place orders (default: dry-run, log only)
//   POLL_SEC       tick interval, default 900
//   STATE_FILE     local state path, default ./.bot-state.json
//   ONCE=1         run a single tick and exit (watchdog mode)
//
// Usage: node bot.mjs           (dry-run unless LIVE=1)
//        node bot.mjs --selftest

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// All ten perpetuals predicted.gg lists for crypto races.
export const COINS = ['BTC', 'ETH', 'SOL', 'HYPE', 'ZEC', 'XRP', 'NEAR', 'AAVE', 'DOGE', 'UNI'];
export const symbolOf = (coin) => `${coin}-PERP.HYPERLIQUID`;
export const RACE_END = Date.parse('2027-01-04T21:54:00Z');
export const FLATTEN_AT = Date.parse('2027-01-04T21:15:00Z');

// Risk budget v3: concentrated trend at 3.6x gross, rails widened so
// a trend day can bank +2.2% instead of being cut at +1.35%. The
// halve level (+1.20%) de-risks into strength rather than exiting,
// and the trail guard only arms at that same level, so ordinary
// intraday noise below it never forces a flatten.
export const CONFIG = {
  targetGrossFrac: 3.6, // sum |weights| across the book
  maxNetFrac: 3.6, // |sum weights| cap (trend days run net long)
  maxSingleFrac: 1.6, // per-coin cap
  carryWeight: 0.8, // funding signal weight (tilt only)
  trendWeight: 0.6, // EMA-gap signal weight
  momentumWeight: 0.25, // 24h return signal weight
  topLongs: 3, // concentrate into the three strongest longs
  topShorts: 1, // plus the single strongest short hedge
  maxStepFrac: 0.005, // TWAP slice cap per order (~0.5% of equity)
  minDeltaFrac: 0.0012, // ignore rebalance deltas below 0.12% of equity
  cooldownMs: 30_000, // at most one slice per coin per 30 seconds
  dayLossCapFrac: -0.011, // -1.10% UTC day: flatten and park
  dayHalveFrac: 0.012, // +1.20% UTC day: halve gross
  dayLockFrac: 0.022, // +2.20% UTC day: flatten and park (bank it)
  trailArmFrac: 0.012, // intraday peak that arms the give-back guard
  trailKeepFrac: 0.6, // flatten if the day keeps less than 60% of peak
  weekLockFrac: 0.045, // +4.5% cumulative: flatten, park for the race
  weekDeriskFrac: -0.02, // -2.0% cumulative: halve gross
  splitDerisk: 0.85, // gross multiplier into a UTC midnight boundary
};

export function ema(values, period) {
  if (!values.length) return 0;
  const k = 2 / (period + 1);
  let out = values[0];
  for (const v of values.slice(1)) out = v * k + out * (1 - k);
  return out;
}

/** Daily realized volatility (fraction) from hourly closes. */
export function dailyVol(closes) {
  if (closes.length < 8) return 0.03;
  const rets = [];
  for (let i = 1; i < closes.length; i++) {
    if (closes[i] > 0 && closes[i - 1] > 0) rets.push(Math.log(closes[i] / closes[i - 1]));
  }
  if (rets.length < 7) return 0.03;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, r) => a + (r - mean) ** 2, 0) / rets.length;
  const vol = Math.sqrt(variance * 24);
  return Math.min(0.12, Math.max(0.008, vol));
}

/**
 * Target signed weights (fraction of equity) per coin.
 * market: { COIN: { price, funding (per hour, fraction), closes[] } }
 * Trend signal: EMA(8)/EMA(21) gap on hourly closes, in percent.
 * Carry signal: a short earns +funding, a long earns -funding, so the
 * carry-desired sign is -sign(funding), scaled by funding per day.
 * Both are divided by realized daily volatility before normalization.
 * Signals are NOT demeaned: a market-wide trend is allowed to tilt the
 * book, bounded by the net cap.
 */
export function computeTargets(market, grossFrac = CONFIG.targetGrossFrac) {
  const raw = {};
  for (const coin of COINS) {
    const m = market[coin];
    if (!m || !(m.price > 0)) continue;
    const carryDailyPct = -m.funding * 24 * 100;
    const slow = ema(m.closes, 21);
    const trendPct = slow > 0 ? (ema(m.closes, 8) / slow - 1) * 100 : 0;
    const dayAgo = m.closes.length > 24 ? m.closes[m.closes.length - 25] : m.closes[0];
    const momentumPct = dayAgo > 0 ? (m.price / dayAgo - 1) * 100 : 0;
    const signal =
      CONFIG.trendWeight * trendPct +
      CONFIG.momentumWeight * momentumPct +
      CONFIG.carryWeight * carryDailyPct;
    raw[coin] = signal / (dailyVol(m.closes) * 100);
  }
  // Concentration: keep only the strongest longs and the strongest
  // short; everything else targets zero and is sliced out. A diffuse
  // ten-coin book cannot reach the paid line; the leaders concentrate.
  const ranked = Object.keys(raw).sort((a, b) => raw[b] - raw[a]);
  const keep = new Set([
    ...ranked.filter((c) => raw[c] > 0).slice(0, CONFIG.topLongs),
    ...ranked.filter((c) => raw[c] < 0).slice(-CONFIG.topShorts),
  ]);
  for (const coin of Object.keys(raw)) if (!keep.has(coin)) raw[coin] = 0;
  const coins = Object.keys(raw);
  if (!coins.length || grossFrac <= 0) return Object.fromEntries(coins.map((c) => [c, 0]));

  let weights = {};
  const grossRaw = coins.reduce((a, c) => a + Math.abs(raw[c]), 0) || 1;
  for (const c of coins) weights[c] = (raw[c] / grossRaw) * grossFrac;
  for (let pass = 0; pass < 3; pass++) {
    let excess = 0;
    const free = [];
    for (const c of coins) {
      if (Math.abs(weights[c]) > CONFIG.maxSingleFrac) {
        excess += Math.abs(weights[c]) - CONFIG.maxSingleFrac;
        weights[c] = Math.sign(weights[c]) * CONFIG.maxSingleFrac;
      } else free.push(c);
    }
    if (excess <= 1e-9 || !free.length) break;
    const freeGross = free.reduce((a, c) => a + Math.abs(weights[c]), 0) || 1;
    for (const c of free) weights[c] += Math.sign(weights[c] || raw[c]) * excess * (Math.abs(weights[c]) / freeGross);
  }

  const net = coins.reduce((a, c) => a + weights[c], 0);
  if (Math.abs(net) > CONFIG.maxNetFrac) {
    const heavy = coins.filter((c) => Math.sign(weights[c]) === Math.sign(net));
    const heavyGross = heavy.reduce((a, c) => a + Math.abs(weights[c]), 0);
    const scale = Math.max(0, (heavyGross - (Math.abs(net) - CONFIG.maxNetFrac)) / heavyGross);
    for (const c of heavy) weights[c] *= scale;
  }
  return weights;
}

/** Gross multiplier from the UTC clock near a split boundary. */
export function splitMultiplier(nowMs) {
  const d = new Date(nowMs);
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  if (mins >= 23 * 60 + 35 || mins < 10) return CONFIG.splitDerisk;
  return 1;
}

/**
 * Daily risk rails. Returns 'park' (flatten, no re-entry today),
 * 'halve', or 'run'.
 */
export function riskAction(dayPnlFrac, dayPeakFrac) {
  if (dayPnlFrac <= CONFIG.dayLossCapFrac) return 'park';
  if (dayPnlFrac >= CONFIG.dayLockFrac) return 'park';
  if (dayPeakFrac >= CONFIG.trailArmFrac && dayPnlFrac < dayPeakFrac * CONFIG.trailKeepFrac) return 'park';
  if (dayPnlFrac >= CONFIG.dayHalveFrac) return 'halve';
  return 'run';
}

/** Week rails from cumulative return since the bot's first tick. */
export function weekAction(cumFrac) {
  if (cumFrac >= CONFIG.weekLockFrac) return 'park';
  if (cumFrac <= CONFIG.weekDeriskFrac) return 'halve';
  return 'run';
}

/** Annualized MPPM(gamma) approximation, for logging and the selftest. */
export function mppmApprox(dailyReturns, gamma = 10, periods = 365) {
  if (!dailyReturns.length) return 0;
  const mean = dailyReturns.reduce((a, r) => a + ((1 + r) ** (1 - gamma)), 0) / dailyReturns.length;
  return (periods / (1 - gamma)) * Math.log(mean);
}

// ---------------------------------------------------------------- live I/O

function requiredEnv(name) {
  const val = process.env[name]?.trim();
  if (!val) throw new Error(`Missing required environment variable: ${name}`);
  return val;
}

async function apiJson(baseUrl, apiKey, path, init = {}) {
  const res = await fetch(`${baseUrl.replace(/\/+$/, '')}${path}`, {
    ...init,
    signal: AbortSignal.timeout(30_000),
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
      ...(init.headers ?? {}),
    },
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}: ${body.slice(0, 300)}`);
  return JSON.parse(body);
}

async function okx(path) {
  const res = await fetch(`https://www.okx.com${path}`, {
    signal: AbortSignal.timeout(20_000),
    headers: { accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`OKX HTTP ${res.status} ${path.split('?')[0]}`);
  const body = await res.json();
  if (body.code !== '0') throw new Error(`OKX code ${body.code} ${path.split('?')[0]}`);
  return body.data ?? [];
}

async function fetchMarket() {
  // One tickers call carries last price for every swap; funding rate
  // and hourly closes come from one call per coin each, spaced out to
  // stay far below public rate limits. OKX funding is per 8 hours;
  // normalize to per hour to match the carry signal. Candles arrive
  // newest first and are reversed into chronological order.
  const tickers = await okx('/api/v5/market/tickers?instType=SWAP');
  const byInst = new Map(tickers.map((t) => [t.instId, t]));
  const market = {};
  for (const coin of COINS) {
    const instId = `${coin}-USDT-SWAP`;
    const t = byInst.get(instId);
    if (!t) continue;
    let funding = 0;
    let closes = [];
    try {
      const fr = await okx(`/api/v5/public/funding-rate?instId=${instId}`);
      funding = (Number(fr[0]?.fundingRate) || 0) / 8;
    } catch {
      funding = 0;
    }
    try {
      const candles = await okx(`/api/v5/market/candles?instId=${instId}&bar=1H&limit=72`);
      closes = candles.map((k) => Number(k[4])).filter((x) => x > 0).reverse();
    } catch {
      closes = [];
    }
    market[coin] = { price: Number(t.last), funding, closes };
    await new Promise((r) => setTimeout(r, 200));
  }
  return market;
}

function loadState(path) {
  if (existsSync(path)) {
    try {
      return JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      /* fall through to a fresh state */
    }
  }
  return {
    seq: Math.floor(Date.now() / 1000),
    day: null,
    dayStartEquity: null,
    dayPeakFrac: 0,
    parkedDay: null,
    raceStartEquity: null,
    weekParked: false,
    lastOrderAt: {},
    fills: 0,
  };
}

function saveState(path, state) {
  writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

function floorToIncrement(qty, increment) {
  if (!(increment > 0)) return qty;
  const floored = Math.floor(qty / increment + 1e-9) * increment;
  return Number(floored.toFixed(10));
}

async function tick(cfg, state) {
  const now = Date.now();
  const [account, posList, instruments] = await Promise.all([
    apiJson(cfg.baseUrl, cfg.apiKey, '/v1/account'),
    apiJson(cfg.baseUrl, cfg.apiKey, '/v1/positions'),
    apiJson(cfg.baseUrl, cfg.apiKey, '/v1/instruments?asset_class=crypto&instrument_type=perp&limit=100').catch(() => ({ items: [] })),
  ]);
  const equity = Number(account.equity ?? 0);
  if (!(equity > 0)) throw new Error('Account equity unavailable or non-positive');
  const qtyIncrement = new Map((instruments.items ?? []).map((i) => [i.symbol, Number(i.qty_increment) || 0]));
  const positions = new Map(
    (posList.items ?? []).map((p) => [String(p.symbol), { qty: Number(p.qty ?? 0), qtyText: String(p.qty ?? '0') }]),
  );

  if (!state.raceStartEquity) state.raceStartEquity = equity;
  const cumFrac = equity / state.raceStartEquity - 1;
  const day = new Date(now).toISOString().slice(0, 10);
  if (state.day !== day) {
    state.day = day;
    state.dayStartEquity = equity;
    state.dayPeakFrac = 0;
  }
  const dayPnlFrac = equity / state.dayStartEquity - 1;
  state.dayPeakFrac = Math.max(state.dayPeakFrac, dayPnlFrac);

  const market = await fetchMarket();
  let gross = CONFIG.targetGrossFrac * splitMultiplier(now);
  let action = riskAction(dayPnlFrac, state.dayPeakFrac);
  const wk = weekAction(cumFrac);
  if (wk === 'park') state.weekParked = true;
  if (state.weekParked || state.parkedDay === day || now >= FLATTEN_AT) action = 'park';
  if (action === 'park') {
    gross = 0;
    if (now < FLATTEN_AT && !state.weekParked) state.parkedDay = day;
  } else if (action === 'halve' || wk === 'halve') {
    gross *= 0.5;
    action = 'halve';
  }
  const targets = computeTargets(market, gross);
  const stamp = new Date(now).toISOString();
  console.log(
    `[${stamp}] equity=${equity.toFixed(2)} dayPnl=${(dayPnlFrac * 100).toFixed(3)}% cum=${(cumFrac * 100).toFixed(3)}% ` +
      `action=${action} gross=${gross.toFixed(2)} fills=${state.fills} ` +
      COINS.map((c) => `${c}:${((targets[c] ?? 0) * 100).toFixed(1)}%`).join(' '),
  );

  for (const coin of COINS) {
    const symbol = symbolOf(coin);
    const price = market[coin]?.price;
    if (!(price > 0)) continue;
    const pos = positions.get(symbol) ?? { qty: 0, qtyText: '0' };
    const currentNotional = pos.qty * price;
    const targetNotional = (targets[coin] ?? 0) * equity;
    let delta = targetNotional - currentNotional;
    const flattening = gross === 0 && Math.abs(currentNotional) > 1;
    if (!flattening) {
      if (Math.abs(delta) < equity * CONFIG.minDeltaFrac) continue;
      if (now - (state.lastOrderAt[coin] ?? 0) < CONFIG.cooldownMs) continue;
      const maxStep = equity * CONFIG.maxStepFrac;
      delta = Math.max(-maxStep, Math.min(maxStep, delta));
    }
    state.seq += 1;
    const clientOrderId = `mf1.${cfg.commit8}.${state.seq}`;
    let order;
    if (delta > 0) {
      order = { client_order_id: clientOrderId, symbol, asset_class: 'crypto', side: 'buy', type: 'market', notional: delta.toFixed(2), time_in_force: 'gtc' };
    } else {
      let sellQty;
      if (flattening && pos.qty > 0) sellQty = pos.qtyText;
      else {
        const q = floorToIncrement(Math.abs(delta) / price, qtyIncrement.get(symbol) ?? 0);
        if (!(q > 0)) continue;
        sellQty = String(q);
      }
      order = { client_order_id: clientOrderId, symbol, asset_class: 'crypto', side: 'sell', type: 'market', qty: sellQty, time_in_force: 'gtc' };
    }
    if (!cfg.live) {
      console.log(`[${stamp}] DRY ${order.side} ${symbol} ${order.notional ? `$${order.notional}` : order.qty} id=${clientOrderId}`);
      continue;
    }
    try {
      const accepted = await apiJson(cfg.baseUrl, cfg.apiKey, '/v1/orders', { method: 'POST', body: JSON.stringify(order) });
      state.fills += 1;
      state.lastOrderAt[coin] = now;
      console.log(
        `[${stamp}] ${order.side} ${symbol} ${order.notional ? `$${order.notional}` : order.qty} id=${clientOrderId} status=${accepted.order?.status ?? 'accepted'}`,
      );
    } catch (err) {
      console.error(`[${stamp}] ${symbol} order refused: ${err.message}`);
    }
  }
  saveState(cfg.stateFile, state);
}

async function main() {
  if (process.argv.includes('--selftest')) return selftest();
  const cfg = {
    baseUrl: process.env.PREDICTED_API_URL?.trim() || process.env.CT_API_URL?.trim() || 'https://api.predicted.gg',
    apiKey: requiredEnv('CT_API_KEY'),
    commit8: requiredEnv('RACE_COMMIT8').toLowerCase(),
    live: process.env.LIVE === '1',
    pollSec: Math.max(30, Number(process.env.POLL_SEC) || 30),
    stateFile: process.env.STATE_FILE?.trim() || './.bot-state.json',
  };
  if (!/^[0-9a-f]{8}$/.test(cfg.commit8)) throw new Error('RACE_COMMIT8 must be exactly 8 hex characters');
  const state = loadState(cfg.stateFile);
  console.log(`Garuda Steady Crypto Carry starting (live=${cfg.live}, commit8=${cfg.commit8}, poll=${cfg.pollSec}s)`);
  while (true) {
    try {
      await tick(cfg, state);
    } catch (err) {
      console.error(`[${new Date().toISOString()}] tick error: ${err.message}`);
    }
    if (process.env.ONCE === '1') break;
    await new Promise((r) => setTimeout(r, cfg.pollSec * 1000));
  }
}

function selftest() {
  const flat = Array.from({ length: 72 }, () => 100);
  const rising = Array.from({ length: 72 }, (_, i) => 100 * (1 + i * 0.001));
  const falling = Array.from({ length: 72 }, (_, i) => 100 * (1 - i * 0.001));
  const market = {
    BTC: { price: 50000, funding: 0.0000125, closes: rising },
    ETH: { price: 1600, funding: -0.00001, closes: rising },
    SOL: { price: 60, funding: -0.000017, closes: flat },
    HYPE: { price: 70, funding: 0.0000125, closes: falling },
    ZEC: { price: 800, funding: 0.0000077, closes: flat },
    XRP: { price: 0.8, funding: -0.000003, closes: falling },
    NEAR: { price: 2.25, funding: 0.0000125, closes: flat },
    AAVE: { price: 97, funding: 0.0000125, closes: rising },
    DOGE: { price: 0.05, funding: 0.0000125, closes: flat },
    UNI: { price: 4.7, funding: 0.0000125, closes: rising },
  };
  const t = computeTargets(market, CONFIG.targetGrossFrac);
  const gross = Object.values(t).reduce((a, w) => a + Math.abs(w), 0);
  const net = Object.values(t).reduce((a, w) => a + w, 0);
  const checks = [
    ['concentrates into at most 4 names', Object.values(t).filter((w) => w !== 0).length <= 4],
    ['longs the strongest uptrend', Math.max(...Object.values(t)) > 0.5],
    ['gross within budget', gross <= CONFIG.targetGrossFrac + 1e-9],
    ['net within cap', Math.abs(net) <= CONFIG.maxNetFrac + 1e-9],
    ['single-coin cap', Object.values(t).every((w) => Math.abs(w) <= CONFIG.maxSingleFrac + 1e-9)],
    ['zero gross is flat', Object.values(computeTargets(market, 0)).every((w) => w === 0)],
    ['loss cap parks', riskAction(-0.0111, 0) === 'park'],
    ['profit lock parks', riskAction(0.0221, 0.0221) === 'park'],
    ['give-back parks', riskAction(0.007, 0.013) === 'park'],
    ['mid profit halves', riskAction(0.013, 0.013) === 'halve'],
    ['trend day below halve still runs', riskAction(0.01, 0.01) === 'run'],
    ['calm day runs', riskAction(0.001, 0.001) === 'run'],
    ['week lock parks', weekAction(0.046) === 'park'],
    ['week derisk halves', weekAction(-0.021) === 'halve'],
    ['split derisk at 23:45 UTC', splitMultiplier(Date.parse('2026-12-29T23:45:00Z')) === CONFIG.splitDerisk],
    ['twap slicing parameters', CONFIG.maxStepFrac <= 0.012 && CONFIG.cooldownMs <= 60_000],
    ['steady gains beat equal-mean swingy gains at gamma=10', mppmApprox([0.001, 0.001, 0.001, 0.001]) > mppmApprox([0.009, -0.007, 0.009, -0.007])],
    ['flat book scores near zero', Math.abs(mppmApprox([0, 0, 0])) < 1e-12],
  ];
  let failed = 0;
  for (const [name, ok] of checks) {
    console.log(`${ok ? 'ok' : 'FAIL'} - ${name}`);
    if (!ok) failed += 1;
  }
  if (failed) process.exit(1);
  console.log(`selftest: ${checks.length} checks passed`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
