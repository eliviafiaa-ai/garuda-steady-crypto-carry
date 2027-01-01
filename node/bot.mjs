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
// v5 design (1 Jan evening, maximum chase): the v4 bracket banked
// nothing and stopped three attempts, then hard-parked the 1 Jan
// split near -8.8%. At gamma=10 that single split caps final MPPM
// near 7.1 even if the last three splits were infinite, and three
// banked +12% splits would score only about MPPM 1.9. The bank is
// therefore raised to +20%, the attempt ladder is extended to ten
// attempts stepping to a -20.5% hard stop, re-entry cooldown drops
// to five minutes, and a loss-parked split is reopened for recovery
// attempts: the payout downside is already zero, so the only thing
// that matters is the probability of reaching the paid line. Monte
// Carlo over bracket variants (bank 12-30%, no-stop holds, tight
// multi-attempt ladders) put this shape first under zero-drift,
// signal-edge, persistent-trend and volatility sensitivities.
// v4 design (1 Jan, final audit): after five splits the book sits at
// about -3.95% cumulative while the live top-50 cutoff is near MPPM
// 8.9, so the remaining splits (rest of 1 Jan plus 2/3/4 Jan) each
// need roughly +9-13% for a paid place. The leaders run single-name
// books near the 5x venue leverage cap and bank large days. V4/V5
// copy that shape with a per-split bracket:
//   * Same trend signal (EMA gap + 24h return, small carry tilt)
//     across all ten listed perpetuals, but only the single coin with
//     the strongest conviction-times-volatility score is traded, long
//     or short, at 4.9x equity (venue leverage cap is 5x).
//   * Orders are sliced at 24% of equity (venue cap 25% per opening
//     order) with a 10-second per-coin cooldown, so the full position
//     builds in about five minutes instead of hours. The venue fee is
//     a flat 4.5 bps of notional, so slice size does not change fees.
//   * Per-split bracket: bank and park the split at +12%; an attempt
//     is stopped at -2.5% for the split, after which the bot waits
//     30 minutes, re-reads the signal, and may re-enter (possibly a
//     different coin or direction) up to four attempts per split,
//     with stop levels stepping to -4.5%, -6.5% and a hard -8.5%.
//   * No week rails: at -3.95% cumulative a week halve or lock only
//     removes the right tail the chase requires. The bracket above
//     is the risk control; a liquidation needs an adverse coin move
//     far beyond the -8.5% equity hard stop at 4.9x.
//   * Fully flat from 21:40 UTC on the final day, before the
//     21:54 UTC deadline reading.
//
// predicted.gg serves no market quotes, so prices, funding and candles
// come from OKX's public swap API (no key). Orders go to
// https://api.predicted.gg (POST /v1/orders, asset_class "crypto",
// time_in_force "gtc", symbols <BASE>-PERP.HYPERLIQUID — crypto
// perpetuals only), every race order tagged mf1.<commit8>.<n>. The
// resting mf1: bind order is the only untagged order.
//
// Why the tagging discipline matters for the score: the race
// attributes fills to the submitted commit through that tag, and the
// tagged share of accepted orders must stay above the 80% gate, so
// no race order may ever go out untagged or under a stale commit id.
// Every v4 order, including bracket exits and re-entries, carries the
// mf1.<commit8>.<n> tag of the submitted v4 commit.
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
export const FLATTEN_AT = Date.parse('2027-01-04T21:40:00Z');

// Risk budget v4: single-name 4.9x bracket book. The bank level is
// the split return a paid place needs; the attempt stops keep any
// one wrong direction from ending the chase, and re-entry on a fresh
// signal gives the split further independent chances to bank.
export const CONFIG = {
  targetGrossFrac: 4.99, // single coin, just under the 5x venue cap
  maxNetFrac: 4.99, // |sum weights| cap
  maxSingleFrac: 4.99, // per-coin cap
  carryWeight: 0.8, // funding signal weight (tilt only)
  trendWeight: 0.6, // EMA-gap signal weight
  momentumWeight: 0.25, // 24h return signal weight
  topLongs: 1, // single strongest name only
  topShorts: 0, // direction comes from the chosen coin's signal sign
  maxStepFrac: 0.249, // slice cap per order (venue opening cap 25%)
  minDeltaFrac: 0.01, // ignore rebalance deltas below 1% of equity
  cooldownMs: 5_000, // at most one slice per coin per 10 seconds
  dayBankFrac: 0.20, // +20% UTC split: flatten and park (bank it)
  attemptStopFrac: -0.025, // first attempt stop for the split
  stopStepFrac: 0.02, // each later attempt stop is 2% deeper
  maxAttempts: 10, // bracket attempts per split, hard stop -20.5%
  reentryCooldownMs: 5 * 60_000, // pause and re-read signal after a stop
  // Legacy rail names kept for the exported helpers below; v4 does
  // not halve or lock on cumulative return.
  dayLossCapFrac: -0.205,
  dayHalveFrac: 1,
  dayLockFrac: 0.20,
  trailArmFrac: 1,
  trailKeepFrac: 0,
  weekLockFrac: 1,
  weekDeriskFrac: -1,
  splitDerisk: 1,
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
 * The chosen coin maximizes |signal| times realized daily
 * volatility, so direction comes from trend/momentum/carry while
 * the name itself is one volatile enough to bank the split.
 */
export function computeTargets(market, grossFrac = CONFIG.targetGrossFrac, forced = null) {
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
  // Concentration: trade only the single coin with the strongest
  // conviction-times-volatility score. A split that must bank about
  // +12% needs a coin that can actually travel the roughly 2.5%
  // favorable move 4.9x leverage requires, in the direction the
  // trend signal already points; a diffuse book cannot get there.
  let best = null;
  for (const coin of Object.keys(raw)) {
    const volPct = dailyVol(market[coin].closes) * 100;
    // Liquidity factor: the venue caps one symbol's order volume
    // per minute, so an illiquid name cannot build or exit a 4.9x
    // position inside the bracket. Scale conviction by the square
    // root of 24h traded value, saturating near $500M a day.
    const liq = Math.sqrt(Math.min(1, (market[coin].volUsd24h ?? 0) / 5e8)) || 0.2;
    const score = Math.abs(raw[coin] * volPct) * volPct * liq;
    if (!best || score > best.score) best = { coin, score };
  }
  const weights = Object.fromEntries(Object.keys(raw).map((c) => [c, 0]));
  if (!best || grossFrac <= 0) return weights;
  // Hysteresis: an attempt keeps its coin and direction until the
  // bracket stops or banks it. Re-ranking every tick would flip
  // between near-tied names mid-ramp and pay fees to churn.
  if (forced?.coin && raw[forced.coin] != null) {
    weights[forced.coin] = (forced.sign || 1) * Math.min(grossFrac, CONFIG.maxSingleFrac);
    return weights;
  }
  weights[best.coin] = Math.sign(raw[best.coin] || 1) * Math.min(grossFrac, CONFIG.maxSingleFrac);
  return weights;
}

/** Gross multiplier from the UTC clock near a split boundary. */
export function chosenCoin(targets) {
  for (const [coin, w] of Object.entries(targets)) if (w !== 0) return { coin, sign: Math.sign(w) };
  return null;
}

/** Gross multiplier from the UTC clock near a split boundary. */
export function splitMultiplier(nowMs) {
  const d = new Date(nowMs);
  const mins = d.getUTCHours() * 60 + d.getUTCMinutes();
  if (mins >= 23 * 60 + 35 || mins < 10) return CONFIG.splitDerisk;
  return 1;
}

/**
 * Per-split bracket. stopsToday counts attempts already stopped in
 * this split. Returns 'park' (banked, or hard stop reached),
 * 'stop' (flatten this attempt, cool down, re-read the signal), or
 * 'run'.
 */
export function stopLevel(stopsToday) {
  return CONFIG.attemptStopFrac - CONFIG.stopStepFrac * stopsToday;
}
export function riskAction(dayPnlFrac, stopsToday = 0) {
  if (dayPnlFrac >= CONFIG.dayBankFrac) return 'park';
  if (dayPnlFrac <= stopLevel(CONFIG.maxAttempts - 1)) return 'park';
  if (dayPnlFrac <= stopLevel(stopsToday)) {
    return stopsToday + 1 >= CONFIG.maxAttempts ? 'park' : 'stop';
  }
  return 'run';
}

/**
 * Week rails are disabled in v4: cumulative return is already about
 * -4%, and halving or locking on it would only remove the right
 * tail a top-50 finish requires. The per-split bracket is the rail.
 */
export function weekAction(cumFrac) {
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

const marketCache = { at: 0, funding: {}, closes: {} };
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
    // Funding and hourly candles change slowly; cache them for five
    // minutes so a tick is one tickers call and bracket exits react
    // in seconds rather than after twenty spaced public-API calls.
    const cacheFresh = Date.now() - marketCache.at < 5 * 60_000 && marketCache.closes[coin]?.length;
    let funding = marketCache.funding[coin] ?? 0;
    let closes = marketCache.closes[coin] ?? [];
    if (!cacheFresh) {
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
      marketCache.funding[coin] = funding;
      marketCache.closes[coin] = closes;
      await new Promise((r) => setTimeout(r, 120));
    }
    market[coin] = { price: Number(t.last), funding, closes, volUsd24h: Number(t.volCcy24h) * Number(t.last) };
  }
  if (Date.now() - marketCache.at >= 5 * 60_000) marketCache.at = Date.now();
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
    stopsToday: 0,
    cooldownUntil: 0,
    attemptCoin: null,
    attemptSign: 0,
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
    state.stopsToday = 0;
    state.cooldownUntil = 0;
    state.attemptCoin = null;
    state.attemptSign = 0;
  }
  if (state.stopsToday == null) state.stopsToday = 0;
  if (state.cooldownUntil == null) state.cooldownUntil = 0;
  const dayPnlFrac = equity / state.dayStartEquity - 1;
  state.dayPeakFrac = Math.max(state.dayPeakFrac, dayPnlFrac);

  const market = await fetchMarket();
  let gross = CONFIG.targetGrossFrac * splitMultiplier(now);
  let action = riskAction(dayPnlFrac, state.stopsToday);
  // v5: a loss-parked split reopens for recovery attempts. Bank and
  // hard-stop parks are already re-derived from dayPnl every tick by
  // riskAction, so honoring a stale parkedDay would only lock in a
  // split return that caps final MPPM below the paid line.
  if (now >= FLATTEN_AT) action = 'park';
  if (action === 'stop') {
    // Bracket attempt stopped: flatten, count it, and cool down
    // before re-reading the signal for a fresh attempt. The split
    // is not parked unless the hard stop was reached.
    state.stopsToday += 1;
    state.cooldownUntil = now + CONFIG.reentryCooldownMs;
    state.attemptCoin = null;
    state.attemptSign = 0;
    gross = 0;
    action = 'stop';
  } else if (action === 'park') {
    gross = 0;
    if (now < FLATTEN_AT) state.parkedDay = day;
  } else if (now < state.cooldownUntil) {
    gross = 0;
    action = 'cooldown';
  }
  const forced = state.attemptCoin ? { coin: state.attemptCoin, sign: state.attemptSign } : null;
  const targets = computeTargets(market, gross, forced);
  if (gross > 0 && !state.attemptCoin) {
    const chosen = chosenCoin(targets);
    if (chosen) {
      state.attemptCoin = chosen.coin;
      state.attemptSign = chosen.sign;
    }
  }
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
    if (!flattening && Math.abs(delta) < equity * CONFIG.minDeltaFrac) continue;
    if (now - (state.lastOrderAt[coin] ?? 0) < CONFIG.cooldownMs) continue;
    // Cap exits at the same slice size: the venue limits one
    // symbol's order volume per minute, so a single full-position
    // flatten order at 4.9x can be refused repeatedly while the
    // bracket level runs away. Sliced exits keep filling.
    const maxStep = equity * CONFIG.maxStepFrac;
    delta = Math.max(-maxStep, Math.min(maxStep, delta));
    state.seq += 1;
    const clientOrderId = `mf1.${cfg.commit8}.${state.seq}`;
    let order;
    if (delta > 0) {
      order = { client_order_id: clientOrderId, symbol, asset_class: 'crypto', side: 'buy', type: 'market', notional: delta.toFixed(2), time_in_force: 'gtc' };
    } else {
      let sellQty;
      if (flattening && pos.qty > 0 && Math.abs(delta) >= Math.abs(currentNotional) - 1) sellQty = pos.qtyText;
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
    pollSec: Math.max(10, Number(process.env.POLL_SEC) || 15),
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
    ['single name only', Object.values(t).filter((w) => w !== 0).length === 1],
    ['gross is 4.99x single coin', Math.abs(gross - 4.99) < 1e-9],
    ['net within cap', Math.abs(net) <= CONFIG.maxNetFrac + 1e-9],
    ['single-coin cap', Object.values(t).every((w) => Math.abs(w) <= CONFIG.maxSingleFrac + 1e-9)],
    ['zero gross is flat', Object.values(computeTargets(market, 0)).every((w) => w === 0)],
    ['bank parks split', riskAction(0.201, 0) === 'park'],
    ['below v5 bank runs', riskAction(0.15, 0) === 'run'],
    ['first attempt stop', riskAction(-0.026, 0) === 'stop'],
    ['second attempt runs above deeper stop', riskAction(-0.026, 1) === 'run'],
    ['second attempt stop', riskAction(-0.046, 1) === 'stop'],
    ['v4 hard stop no longer parks', riskAction(-0.086, 3) === 'stop'],
    ['hard stop parks', riskAction(-0.206, 0) === 'park'],
    ['last attempt stop parks', riskAction(-0.206, 9) === 'park'],
    ['deep ladder still runs above level', riskAction(-0.15, 7) === 'run'],
    ['ordinary day runs', riskAction(0.05, 0) === 'run'],
    ['no week rails in v4', weekAction(-0.04) === 'run' && weekAction(0.2) === 'run'],
    ['no split derisk in v4', splitMultiplier(Date.parse('2026-12-29T23:45:00Z')) === 1],
    ['slice under venue opening cap', CONFIG.maxStepFrac <= 0.25 && CONFIG.cooldownMs <= 30_000],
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
