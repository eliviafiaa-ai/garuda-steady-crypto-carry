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
  ['single name only', Object.values(t).filter((w) => w !== 0).length === 1],
  ['gross is 4.9x', Math.abs(gross - 4.9) < 1e-9],
  ['net within cap', Math.abs(net) <= CONFIG.maxNetFrac + 1e-9],
  ['single-coin cap', Object.values(t).every((w) => Math.abs(w) <= CONFIG.maxSingleFrac + 1e-9)],
  ['bank parks split', riskAction(0.121, 0) === 'park'],
  ['first attempt stop', riskAction(-0.026, 0) === 'stop'],
  ['re-entry runs above deeper stop', riskAction(-0.026, 1) === 'run'],
  ['hard stop parks', riskAction(-0.086, 0) === 'park'],
  ['ordinary day runs', riskAction(0.05, 0) === 'run'],
  ['no week rails in v4', weekAction(-0.04) === 'run' && weekAction(0.2) === 'run'],
  ['no split derisk in v4', splitMultiplier(Date.parse('2026-12-29T23:50:00Z')) === 1],
  ['steady beats equal-mean swingy at gamma=10', mppmApprox([0.001, 0.001, 0.001, 0.001]) > mppmApprox([0.009, -0.007, 0.009, -0.007])],
  ['bind nonce shape', /^mf1:[a-z2-7]{40}$/.test(nonce)],
  ['bind nonce deterministic', nonce === computeBindNonce('predicted-crypto-week-02', 'account-id', 'agt_example')],
  ['slice under venue opening cap', CONFIG.maxStepFrac <= 0.25 && CONFIG.cooldownMs <= 30_000],
  ['v4 gross and single caps', CONFIG.targetGrossFrac === 4.9 && CONFIG.maxSingleFrac === 4.9],
  ['v4 bracket rails', CONFIG.dayBankFrac === 0.12 && CONFIG.attemptStopFrac === -0.025 && CONFIG.maxAttempts === 4],
];
let failed = 0;
for (const [name, ok] of checks) {
  console.log(`${ok ? 'ok' : 'FAIL'} - ${name}`);
  if (!ok) failed += 1;
}
if (failed) process.exit(1);
console.log(`selftest: ${checks.length} checks passed`);
