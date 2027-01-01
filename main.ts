// Sandbox entrypoint for predicted-crypto-week-02 (Node 22, standard
// library only). The make.fun sandbox is network-isolated with
// env_secrets: false, so this program does exactly one deterministic
// thing: validate the bind file's shape and copy PREDICTED.json from the
// repository root (/bot) to /output/PREDICTED.json, byte for byte. The
// live trading bot in node/bot.mjs runs on the entrant's own machine
// against https://api.predicted.gg throughout the race window. The v5
// strategy is a single-name 4.99x bracket book: bank a split at +20%,
// stop an attempt at -2.5% stepping by 2% to a -20.5% hard stop over
// at most ten signal re-entries per split, with loss-parked splits
// reopened for recovery, sized for the return the live top-50 MPPM
// cutoff requires over the remaining splits. The entry
// title in the README stays Garuda Steady Crypto Carry, the claimed
// agent's display name, which must not change during the race. This
// entrypoint itself never trades: it only validates and copies the
// bind file, so the sandbox run stays deterministic and offline.

import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const BOT_DIR = process.env.MAKEFUN_BOT_DIR ?? '/bot';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const MAX_BIND_BYTES = 16_384;
const NONCE_RE = /^mf1:[a-z2-7]{40}$/;

function fail(message: string): never {
  console.error(`PREDICTED.json: ${message}`);
  process.exit(1);
}

const source = join(BOT_DIR, 'PREDICTED.json');
let raw: string;
try {
  raw = readFileSync(source, 'utf8');
} catch (err) {
  fail(`could not be read from ${BOT_DIR}: ${(err as Error).message}`);
}
if (Buffer.byteLength(raw, 'utf8') > MAX_BIND_BYTES) {
  fail(`exceeds the ${MAX_BIND_BYTES}-byte bind-file cap`);
}

let parsed: unknown;
try {
  parsed = JSON.parse(raw);
} catch {
  fail('is not valid JSON');
}
const bind = parsed as {
  handle?: unknown;
  order?: {
    client_order_id?: unknown;
    symbol?: unknown;
    side?: unknown;
    type?: unknown;
    qty?: unknown;
    limit_price?: unknown;
    asset_class?: unknown;
  };
  receipt?: { signature?: unknown; agent_id?: unknown; client_order_id?: unknown };
};
if (typeof bind.handle !== 'string' || bind.handle.length === 0) {
  fail('is missing the agent handle');
}
if (bind.order?.symbol !== 'BTC-USD' || bind.order?.side !== 'buy') {
  fail('bind order is not the resting BTC-USD limit buy');
}
if (
  bind.order?.type !== 'limit' ||
  bind.order?.asset_class !== 'crypto' ||
  String(bind.order?.qty) !== '0.0001' ||
  String(bind.order?.limit_price) !== '1'
) {
  fail('bind order is not the far-below-touch resting limit (qty 0.0001 at price 1)');
}
if (typeof bind.receipt?.agent_id !== 'string' || bind.receipt.agent_id.length === 0) {
  fail('receipt is missing the agent id');
}
if (typeof bind.order?.client_order_id !== 'string' || !NONCE_RE.test(bind.order.client_order_id)) {
  fail('order client_order_id is not an mf1:<40-char base32> bind nonce');
}
if (bind.receipt?.client_order_id !== bind.order.client_order_id) {
  fail('receipt nonce does not match the bind order nonce');
}
if (typeof bind.receipt?.signature !== 'string' || bind.receipt.signature.length === 0) {
  fail('is missing the signed receipt');
}

mkdirSync(OUTPUT_DIR, { recursive: true });
copyFileSync(source, join(OUTPUT_DIR, 'PREDICTED.json'));
console.log(`Bound agent @${bind.handle}: PREDICTED.json copied to ${OUTPUT_DIR}.`);
