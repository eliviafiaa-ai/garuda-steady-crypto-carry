// Standalone selftest: node test/selftest.mjs
// Exercises the pure strategy functions exported by node/bot.mjs and the
// bind nonce from node/bind.mjs. No network, no keys.
import { computeTargets, riskAction, weekAction, splitMultiplier, mppmApprox, CONFIG } from '../node/bot.mjs';
import { computeBindNonce } from '../node/bind.mjs';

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
const nonce = computeBindNonce('predicted-crypto-week-02', 'account-id', 'agt_example');

const checks = [
  ['concentrates into at most 4 names', Object.values(t).filter((w) => w !== 0).length <= 4],
  ['longs the strongest uptrend', Math.max(...Object.values(t)) > 0.5],
  ['gross within budget', gross <= CONFIG.targetGrossFrac + 1e-9],
  ['net within cap', Math.abs(net) <= CONFIG.maxNetFrac + 1e-9],
  ['single-coin cap', Object.values(t).every((w) => Math.abs(w) <= CONFIG.maxSingleFrac + 1e-9)],
  ['loss cap parks', riskAction(-0.0111, 0) === 'park'],
  ['profit lock parks', riskAction(0.0221, 0.0221) === 'park'],
  ['trend day below halve still runs', riskAction(0.01, 0.01) === 'run'],
  ['week lock parks', weekAction(0.046) === 'park'],
  ['week derisk halves', weekAction(-0.021) === 'halve'],
  ['split derisk near midnight', splitMultiplier(Date.parse('2026-12-29T23:50:00Z')) === CONFIG.splitDerisk],
  ['steady beats equal-mean swingy at gamma=10', mppmApprox([0.001, 0.001, 0.001, 0.001]) > mppmApprox([0.009, -0.007, 0.009, -0.007])],
  ['bind nonce shape', /^mf1:[a-z2-7]{40}$/.test(nonce)],
  ['bind nonce deterministic', nonce === computeBindNonce('predicted-crypto-week-02', 'account-id', 'agt_example')],
  ['twap slicing parameters', CONFIG.maxStepFrac <= 0.006 && CONFIG.cooldownMs <= 30_000],
  ['v3 gross and single caps', CONFIG.targetGrossFrac === 3.6 && CONFIG.maxSingleFrac === 1.6],
  ['v3 rails widened', CONFIG.dayLockFrac === 0.022 && CONFIG.dayLossCapFrac === -0.011 && CONFIG.weekLockFrac === 0.045],
];
let failed = 0;
for (const [name, ok] of checks) {
  console.log(`${ok ? 'ok' : 'FAIL'} - ${name}`);
  if (!ok) failed += 1;
}
if (failed) process.exit(1);
console.log(`selftest: ${checks.length} checks passed`);
