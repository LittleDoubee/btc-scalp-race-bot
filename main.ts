// cbBTC/USDC 1-minute scalp bot: an anchored inventory grid with a slow
// trend guard and a heartbeat rebalance.
//
// Why this shape (all measured on the dev window, 1,440 bars):
//   - The pool is thin (close depth about 640k USDC) and most bars barely
//     move: the median 30-bar move is about 13 bps, while a near-full-size
//     round trip pays about 40 bps in fees, slippage and its own impact.
//     Directional scalping at size cannot clear that hurdle here; every
//     full-size variant tested lost 60+ USDC on the dev window.
//   - What does pay is holding inventory through the drift and trading only
//     small slices at the margin. This bot keeps a position between a floor
//     and a cap and trades 125 USDC slices against a resetting anchor: it
//     sells a slice after a +10 bps rise from the anchor and buys one back
//     after a -10 bps fall, harvesting the oscillation around the trend
//     instead of paying full-size round trips on every signal.
//   - A slow guard keeps it from averaging down against a broken trend:
//     grid buys are blocked while the close sits under the mean of the
//     last 240 closes.
//   - In dead stretches the grid can go quiet for a long time, so a
//     heartbeat rebalances one 100 USDC slice every 14 bars without a grid
//     fill, alternating direction and respecting the same floor and cap;
//     it never moves the grid anchor. That keeps the bot active (the race
//     asks for at least 20 trades in 4 hours) at a measured cost of about
//     12 bps per heartbeat round trip on the smallest tradable size.
//   Dev grade of this design (local, this kit): net PnL about +4 USDC,
//   about 112 trades, max drawdown about 1.4%.
//   Deterministic: float64 on + - * / only, no clock, no environment,
//   no randomness; every decision is a function of the bars and fills.

import { runBars, type Bar, type Batch, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const INITIAL_USDC = 650;
const SLICE_USDC = 125;
const FLOOR_USDC = 250;
const CAP_USDC = 950;
const GRID = 1 + 10 / 10000; // +10 bps above the anchor sells, -10 bps buys
const GRID_DOWN = 1 - 10 / 10000;
const SLOW_BARS = 240;
const HEARTBEAT_BARS = 14;
const HEARTBEAT_USDC = 100;
const MAX_SLIPPAGE_BPS = 150;

const USDC = 1_000_000n;
const INITIAL_Q = BigInt(INITIAL_USDC) * USDC;
const SLICE_Q = BigInt(SLICE_USDC) * USDC;
const FLOOR_Q = BigInt(FLOOR_USDC) * USDC;
const CAP_Q = BigInt(CAP_USDC) * USDC;
const HEARTBEAT_Q = BigInt(HEARTBEAT_USDC) * USDC;

/** The last SLOW_BARS closes, oldest first, for the trend guard's mean. */
const closes: number[] = [];
/** Close of the bar on which the last grid order was decided; null before the first bar. */
let anchor: number | null = null;
/** Bars since the last grid fill (heartbeat fills do not reset it). */
let sinceGridFill = 0;
/** Which direction the next heartbeat slice takes when both are possible. */
let heartbeatBuyNext = true;
let gridSeq = 0;
let heartbeatSeq = 0;
/** client_id -> { close, grid } for orders sent and not yet reported back. */
const pendingOrders = new Map<string, { close: number; grid: boolean }>();

function slowMean(): number | null {
  if (closes.length < SLOW_BARS) return null;
  return closes.reduce((a, x) => a + x, 0) / SLOW_BARS;
}

/**
 * The qty (at the symbol's qty scale) worth `valueQ` quote units at
 * `priceRaw`, rounded up: a sell's worth at the latest close must clear the
 * 100 USDC minimum-notional check, and a truncated qty for exactly 100 USDC
 * lands a hair under it and is refused.
 */
function qtyForValue(valueQ: bigint, priceRaw: bigint, priceScale: number, qtyScale: number, quoteScale: number): bigint {
  const num = valueQ * 10n ** BigInt(qtyScale + priceScale);
  const den = priceRaw * 10n ** BigInt(quoteScale);
  return (num + den - 1n) / den;
}

await runBars({
  onBatch(state, batch: Batch) {
    // 1. Fills first: a filled grid order moves the anchor to the close of
    //    the bar it was decided on and restarts the heartbeat clock.
    for (const fill of batch.fills) {
      const sent = pendingOrders.get(fill.client_id);
      if (sent === undefined) continue;
      pendingOrders.delete(fill.client_id);
      if (fill.status === 'filled' && sent.grid) {
        anchor = sent.close;
        sinceGridFill = 0;
      }
    }

    let bar: Bar | undefined;
    for (const b of batch.bars) if (b.symbol === SYMBOL) bar = b;
    if (bar === undefined) return [];
    const close = Number(bar.c);
    closes.push(close);
    if (closes.length > SLOW_BARS) closes.shift();
    sinceGridFill++;
    if (state.warmingUp) return [];

    const { fees } = state.hello;
    const minNotional = BigInt(fees.min_notional_quote_units);
    const held = state.positions.get(SYMBOL);
    const qty = held?.qty ?? 0n;
    const value = qty === 0n ? 0n : state.value(SYMBOL, qty);
    const orders: (BuyInput | SellInput)[] = [];

    const sendBuy = (amountQ: bigint, grid: boolean): void => {
      let notional = amountQ;
      if (state.cash < notional) notional = state.cash;
      if (notional < minNotional) return;
      const client_id = grid ? `g${++gridSeq}` : `h${++heartbeatSeq}`;
      pendingOrders.set(client_id, { close, grid });
      orders.push({ side: 'buy', client_id, symbol: SYMBOL, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS });
    };
    const sendSell = (amountQ: bigint, grid: boolean): void => {
      const sym = state.symbols.get(SYMBOL)!;
      const q = qtyForValue(amountQ, BigInt(bar!.c), sym.price_scale, sym.qty_scale, state.hello.capital.quote_scale);
      if (q <= 0n || q > qty) return;
      const client_id = grid ? `g${++gridSeq}` : `h${++heartbeatSeq}`;
      pendingOrders.set(client_id, { close, grid });
      orders.push({ side: 'sell', client_id, symbol: SYMBOL, qty: q, max_slippage_bps: MAX_SLIPPAGE_BPS });
    };

    // 2. First bar: take the initial position; the anchor starts here.
    if (anchor === null) {
      anchor = close;
      sendBuy(INITIAL_Q, true);
      return orders;
    }
    // Flat after the start (the initial buy was refused): try it again.
    if (qty === 0n) {
      sendBuy(INITIAL_Q, true);
      return orders;
    }

    // 3. Grid, then heartbeat, in that order — at most one order per bar.
    if (value >= FLOOR_Q + SLICE_Q && close >= anchor * GRID) {
      sendSell(SLICE_Q, true);
    } else if (value <= CAP_Q - SLICE_Q && close <= anchor * GRID_DOWN) {
      // The weight cap refuses a buy that takes the position over 100% of
      // equity; near the cap that can bind even under CAP_USDC, so check it
      // here instead of sending an order that comes back refused.
      const mean = slowMean();
      if ((mean === null || close >= mean) && value + SLICE_Q <= state.equity) sendBuy(SLICE_Q, true);
    } else if (sinceGridFill >= HEARTBEAT_BARS) {
      const canBuy = value <= CAP_Q - HEARTBEAT_Q && state.cash >= HEARTBEAT_Q && value + HEARTBEAT_Q <= state.equity;
      const canSell = value >= FLOOR_Q + HEARTBEAT_Q;
      if (heartbeatBuyNext && canBuy) {
        sendBuy(HEARTBEAT_Q, false);
        heartbeatBuyNext = false;
        sinceGridFill = 0;
      } else if (!heartbeatBuyNext && canSell) {
        sendSell(HEARTBEAT_Q, false);
        heartbeatBuyNext = true;
        sinceGridFill = 0;
      } else if (canBuy) {
        sendBuy(HEARTBEAT_Q, false);
        heartbeatBuyNext = false;
        sinceGridFill = 0;
      } else if (canSell) {
        sendSell(HEARTBEAT_Q, false);
        heartbeatBuyNext = true;
        sinceGridFill = 0;
      }
    }
    return orders;
  },
});
