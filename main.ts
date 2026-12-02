// Anchor-grid inventory bot for the cbBTC/USDC 1-minute scalp race.
//
// Idea: keep a core inventory near BASE (USDC value at the latest close) and
// trade small slices against short-lived wiggles around the price of the most
// recent fill (the anchor). When the close moves STEP_BPS above the anchor we
// sell one slice; when it moves STEP_BPS below, we buy one slice back, but
// never while price sits under its long moving average (no catching a falling
// knife). Position value is fenced into [FLOOR, CAP]. If nothing fills for
// IDLE_BARS bars, a heartbeat order nudges inventory back toward BASE so the
// bot keeps trading (the race rewards >= 20 filled trades) without chasing.
//
// All decisions are pure functions of the bars and fills seen so far: no
// clock, no randomness, no environment reads, so the two graded executions
// produce byte-identical action logs.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

const SYM = 'CBBTC';
const USDC = 1_000_000n; // quote units per 1 USDC

const BASE = 600n * USDC; // target inventory value
const FLOOR = 250n * USDC; // never sell below this value (except heartbeat no)
const CAP = 950n * USDC; // never buy above this value
const SLICE = 150n * USDC; // grid slice size
const HEART = 100n * USDC; // heartbeat order size (also the minimum buy)
const STEP_BPS = 15n; // grid step around the anchor, in bps
const MA_LEN = 240; // long moving-average length in bars
const IDLE_BARS = 14; // bars without a fill before the heartbeat fires
const SLIP_BPS = 250; // max_slippage_bps sent with every order

const closes: bigint[] = [];
let anchor: bigint | null = null; // raw price of the most recent fill
let sinceFill = 0; // batches since the last filled order

function maOk(close: bigint): boolean {
  // True when close is at or above the mean of the last MA_LEN closes
  // (all closes so far when fewer are available). Cross-multiplied to stay
  // in exact integer arithmetic.
  const n = closes.length;
  if (n === 0) return true;
  const from = n > MA_LEN ? n - MA_LEN : 0;
  let sum = 0n;
  for (let i = from; i < n; i++) sum += closes[i]!;
  const count = BigInt(n - from);
  return close * count >= sum;
}

function qtyForValue(state: BarsState, valueQuote: bigint): bigint {
  // Quantity of SYM whose worth at the latest close is about valueQuote.
  const pos = state.positions.get(SYM);
  if (pos === undefined || pos.qty === 0n) return 0n;
  const held = state.value(SYM, pos.qty);
  if (held <= 0n) return 0n;
  return (pos.qty * valueQuote) / held;
}

await runBars({
  onBatch(state: BarsState, batch: Batch): OrderInput[] {
    if (state.warmingUp) return [];
    const close = state.close(SYM);
    if (close === null) return [];
    closes.push(close);

    // Fold this batch's fills into the anchor before deciding.
    let filled = false;
    for (const f of batch.fills) {
      if (f.status === 'filled' && f.symbol === SYM) {
        anchor = BigInt(f.price);
        filled = true;
      }
    }
    sinceFill = filled ? 0 : sinceFill + 1;

    const pos = state.positions.get(SYM);
    const heldQty = pos?.qty ?? 0n;
    const heldVal = heldQty === 0n ? 0n : state.value(SYM, heldQty);
    const orders: OrderInput[] = [];

    // First trade ever: take the base position in slices under the cap.
    if (anchor === null) {
      if (heldVal < BASE && state.cash >= HEART && maOk(close)) {
        const want = BASE - heldVal;
        const spend = want > SLICE ? SLICE : want;
        if (spend >= HEART) {
          orders.push({ side: 'buy', symbol: SYM, notional_quote_units: spend, max_slippage_bps: SLIP_BPS });
        }
      }
      return orders;
    }

    const up = anchor * (10_000n + STEP_BPS); // sell trigger, x10000
    const down = anchor * (10_000n - STEP_BPS); // buy trigger, x10000
    const px = close * 10_000n;

    if (px >= up && heldVal > FLOOR) {
      // Price ran above the anchor: bank one slice, keep the floor.
      let sellVal = heldVal - FLOOR;
      if (sellVal > SLICE) sellVal = SLICE;
      if (sellVal >= HEART) {
        orders.push({ side: 'sell', symbol: SYM, qty: qtyForValue(state, sellVal), max_slippage_bps: SLIP_BPS });
        return orders;
      }
    }

    if (px <= down && heldVal < CAP && maOk(close)) {
      // Price dipped below the anchor and the trend filter allows buying.
      let buyVal = CAP - heldVal;
      if (buyVal > SLICE) buyVal = SLICE;
      if (buyVal > state.cash) buyVal = state.cash;
      if (buyVal >= HEART) {
        orders.push({ side: 'buy', symbol: SYM, notional_quote_units: buyVal, max_slippage_bps: SLIP_BPS });
        return orders;
      }
    }

    // Heartbeat: quiet for too long, drift inventory back toward BASE.
    if (sinceFill >= IDLE_BARS) {
      if (heldVal < BASE - HEART && state.cash >= HEART && maOk(close)) {
        let buyVal = BASE - heldVal;
        if (buyVal > state.cash) buyVal = state.cash;
        if (buyVal >= HEART) {
          orders.push({ side: 'buy', symbol: SYM, notional_quote_units: buyVal, max_slippage_bps: SLIP_BPS });
        }
      } else if (heldVal > BASE + HEART) {
        let sellVal = heldVal - BASE;
        if (sellVal > heldVal) sellVal = heldVal;
        if (sellVal >= HEART) {
          orders.push({ side: 'sell', symbol: SYM, qty: qtyForValue(state, sellVal), max_slippage_bps: SLIP_BPS });
        }
      }
    }
    return orders;
  },
});
