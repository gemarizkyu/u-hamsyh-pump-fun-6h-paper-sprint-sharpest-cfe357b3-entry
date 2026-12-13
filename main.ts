// Sharpest paper sprint bot: confirmed momentum, small first clip, pyramid only
// into strength, hard exits. Pure function of the batch stream (no clock, no
// randomness, no I/O beyond the shim), so both graded runs match byte for byte.
//
// Idea: fresh pump.fun launches are mostly bundled clusters that dump, so a coin
// must first survive a while and build real SOL depth. It becomes a buy only
// when its recent tape shows broad, accelerating buy pressure: net SOL inflow,
// many distinct buyers, price pressing its window high and already up on the
// window. The first clip is small; adds happen only while price holds above the
// last clip and flow stays positive, so false starts stay cheap and runners
// get size. Exits are mechanical: stop loss, trailing stop once in profit,
// take profit, flow reversal, and a time cap. Small probe round trips keep the
// 20-coin guardrail safely met even if momentum entries are scarce; probes are
// sized just above the 0.01 SOL round-trip floor so their fee drag stays tiny.

import { runBot, type Batch, type BotState, type OrderInput, type Pubkey } from './vendor/makefun-bot.ts';

const SOL = 1_000_000_000n;
const WINDOW = 250; // slots of tape judged for entry
const MIN_AGE = 30; // slots since create before a coin may be bought
const MAX_AGE = 6000; // older than this, momentum entries are stale
const MIN_REAL = 10n * SOL; // real SOL reserve floor at entry
const MIN_NET_INFLOW = 2_500_000_000n; // net buy SOL over the window
const MIN_BUYS = 14;
const MIN_BUYERS = 10;
const MIN_BUY_SHARE = 0.62;
const MIN_RUNUP = 1.15; // price vs window start
const NEAR_HIGH = 0.97; // price vs window high
const FIRST_CLIP = 60_000_000n; // 0.06 SOL first clip
const ADD_CLIP = 60_000_000n; // 0.06 SOL per pyramid add
const MAX_STAKE = 240_000_000n; // 0.24 SOL per coin all-in (first clip + 3 adds)
const MAX_ADDS = 3;
const ADD_DELAY = 20; // slots between clips
const ADD_STEP = 1.02; // add only if price >= last clip price * this
const STOP = 0.85; // sell if value <= cost * this
const TRAIL_ARM = 1.12; // trailing stop arms once value >= cost * this
const TRAIL = 0.85; // sell if value <= peak value * this (once armed)
const TAKE_PROFIT = 1.6; // sell if value >= cost * this
const MAX_HOLD = 1500; // slots
const REVERSAL_WINDOW = 250;
const REVERSAL_OUTFLOW = 1_200_000_000n; // net sell SOL that counts as reversal
const PROBE = 15_000_000n; // 0.015 SOL guardrail probe (floor is 0.01)
const FEE_KEEP = 0.9875; // approx value kept after curve fees on a sell

interface TapeTrade {
  slot: number;
  buy: boolean;
  sol: bigint;
  user: Pubkey;
  price: number;
}

interface Coin {
  tape: TapeTrade[];
  createdSlot: number | null;
  clips: number;
  spent: bigint;
  lastClipSlot: number;
  lastClipPrice: number;
  firstBuySlot: number;
  peakValue: number; // lamports, as float for ratio math
  probe: boolean;
  exiting: boolean;
}

const coins = new Map<Pubkey, Coin>();
const roundTripped = new Set<Pubkey>();
const boughtOnce = new Set<Pubkey>();
let firstSlot = -1;

function coin(mint: Pubkey): Coin {
  let c = coins.get(mint);
  if (!c) {
    c = {
      tape: [], createdSlot: null, clips: 0, spent: 0n, lastClipSlot: -1,
      lastClipPrice: 0, firstBuySlot: -1, peakValue: 0, probe: false, exiting: false,
    };
    coins.set(mint, c);
  }
  return c;
}

function priceOf(vQuote: bigint, vToken: bigint): number {
  if (vToken === 0n) return 0;
  return Number(vQuote) / Number(vToken);
}

// Approximate SOL a full sell would return right now, fees included.
function sellValue(state: BotState, mint: Pubkey, tokens: bigint): number {
  const curve = state.curves.get(mint);
  if (!curve || tokens === 0n) return 0;
  const vq = Number(curve.virtual_quote_reserves);
  const vt = Number(curve.virtual_token_reserves);
  const t = Number(tokens);
  return (vq * t) / (vt + t) * FEE_KEEP;
}

interface Flow {
  net: bigint;
  buys: number;
  sells: number;
  buyers: Set<Pubkey>;
  biggestSell: bigint;
  startPrice: number;
  highPrice: number;
  lastBuy: boolean;
}

function flow(c: Coin, now: number, window: number): Flow {
  const f: Flow = {
    net: 0n, buys: 0, sells: 0, buyers: new Set(), biggestSell: 0n,
    startPrice: 0, highPrice: 0, lastBuy: false,
  };
  for (const t of c.tape) {
    if (t.slot < now - window) continue;
    if (f.startPrice === 0) f.startPrice = t.price;
    if (t.price > f.highPrice) f.highPrice = t.price;
    if (t.buy) {
      f.net += t.sol; f.buys += 1; f.buyers.add(t.user); f.lastBuy = true;
    } else {
      f.net -= t.sol; f.sells += 1; f.lastBuy = false;
      if (t.sol > f.biggestSell) f.biggestSell = t.sol;
    }
  }
  return f;
}

function entrySignal(state: BotState, mint: Pubkey, c: Coin, now: number): boolean {
  const curve = state.curves.get(mint);
  if (!curve || curve.complete) return false;
  if (c.createdSlot === null) return false;
  const age = now - c.createdSlot;
  if (age < MIN_AGE || age > MAX_AGE) return false;
  if (curve.real_quote_reserves < MIN_REAL) return false;
  const f = flow(c, now, WINDOW);
  if (f.net < MIN_NET_INFLOW || f.buys < MIN_BUYS || f.buyers.size < MIN_BUYERS) return false;
  if (f.buys / Math.max(1, f.buys + f.sells) < MIN_BUY_SHARE) return false;
  if (!f.lastBuy) return false;
  if (f.biggestSell > f.net / 2n) return false; // one whale exit spoils the tape
  const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
  if (f.startPrice <= 0 || price < f.startPrice * MIN_RUNUP) return false;
  if (price < f.highPrice * NEAR_HIGH) return false;
  return true;
}

// Why a held position should be sold now, or null to keep holding. Order
// matters: probes leave at once, hard risk exits before profit taking, and
// the slow exits (time cap, flow reversal) only fire when nothing sharper did.
function exitReason(c: Coin, now: number, cost: number, value: number): string | null {
  if (c.probe) return 'probe'; // probes round-trip immediately
  if (value <= cost * STOP) return 'stop';
  if (value >= cost * TAKE_PROFIT) return 'take-profit';
  if (c.peakValue >= cost * TRAIL_ARM && value <= c.peakValue * TRAIL) return 'trailing';
  if (c.firstBuySlot >= 0 && now - c.firstBuySlot > MAX_HOLD) return 'time-cap';
  if (value < cost * 1.05 && flow(c, now, REVERSAL_WINDOW).net < -REVERSAL_OUTFLOW) {
    return 'reversal';
  }
  return null;
}

await runBot({
  onBatch(state: BotState, batch: Batch): OrderInput[] {
    const now = batch.slot;
    if (firstSlot < 0) firstSlot = now;
    const orders: OrderInput[] = [];

    // Fold this batch into our own tape and bookkeeping.
    for (const e of batch.events) {
      const c = coin(e.mint);
      if (e.event === 'CreateEvent') {
        c.createdSlot = e.slot;
      } else if (e.event === 'TradeEvent') {
        c.tape.push({
          slot: e.slot, buy: e.is_buy, sol: BigInt(e.quote_amount), user: e.user,
          price: priceOf(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves)),
        });
        if (c.tape.length > 400) c.tape.splice(0, c.tape.length - 400);
      }
    }
    for (const fill of batch.fills) {
      if (fill.status !== 'filled') continue;
      if (fill.side === 'buy' && BigInt(fill.quote_lamports) >= 10_000_000n) {
        boughtOnce.add(fill.mint);
      }
      if (fill.side === 'sell' && boughtOnce.has(fill.mint)) {
        roundTripped.add(fill.mint);
        const c = coins.get(fill.mint);
        if (c) { c.clips = 0; c.spent = 0n; c.peakValue = 0; c.probe = false; c.exiting = false; }
      }
    }

    const pendingMints = new Set<Pubkey>();
    for (const p of state.pending.values()) pendingMints.add(p.order.mint);

    // --- exits first: they free position slots and cash for entries.
    for (const [mint, holding] of state.positions) {
      const c = coin(mint);
      if (c.exiting || pendingMints.has(mint)) continue;
      const cost = Number(holding.cost_lamports);
      const value = sellValue(state, mint, holding.token_amount);
      if (value > c.peakValue) c.peakValue = value;
      if (exitReason(c, now, cost, value) !== null) {
        c.exiting = true;
        orders.push({ side: 'sell', mint, token_amount: holding.token_amount, max_slippage_bps: 1500 });
      }
    }

    // --- entries and pyramids. Keep one committed slot spare for probes.
    let committed = state.committedPositionCount();
    const maxNormal = state.hello.caps.max_open_positions - 1;
    for (const [mint, c] of coins) {
      if (orders.length >= state.hello.caps.max_orders_per_batch) break;
      if (pendingMints.has(mint) || c.exiting) continue;
      const curve = state.curves.get(mint);
      if (!curve || curve.complete) continue;
      const price = priceOf(curve.virtual_quote_reserves, curve.virtual_token_reserves);
      if (!(price > 0) || !Number.isFinite(price)) continue; // empty curve: no clip math
      const cap = state.maxBuyLamports(mint);
      const held = state.positions.has(mint);

      if (held && c.clips > 0 && c.clips <= MAX_ADDS && c.spent < MAX_STAKE) {
        // Pyramid only into strength with flow still positive.
        if (now - c.lastClipSlot < ADD_DELAY) continue;
        if (price < c.lastClipPrice * ADD_STEP) continue;
        if (flow(c, now, REVERSAL_WINDOW).net <= 0n) continue;
        let amount = ADD_CLIP;
        if (amount > cap) amount = cap;
        if (c.spent + amount > MAX_STAKE) amount = MAX_STAKE - c.spent;
        if (amount < 10_000_000n) continue;
        if (amount > state.freeCashLamports()) continue;
        c.clips += 1; c.spent += amount; c.lastClipSlot = now; c.lastClipPrice = price;
        orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: 800 });
        continue;
      }

      if (held || c.clips > 0) continue;
      if (committed >= maxNormal) break;
      if (!entrySignal(state, mint, c, now)) continue;
      let amount = FIRST_CLIP;
      if (amount > cap) amount = cap;
      if (amount < 10_000_000n) continue;
      if (amount > state.freeCashLamports()) continue;
      c.clips = 1; c.spent = amount; c.lastClipSlot = now; c.lastClipPrice = price;
      c.firstBuySlot = now; c.peakValue = 0; c.probe = false;
      committed += 1;
      orders.push({ side: 'buy', mint, quote_lamports: amount, max_slippage_bps: 800 });
    }

    // --- guardrail probes: pace round trips so 20 coins is never in doubt.
    const elapsed = now - firstSlot;
    const paceTarget = Math.min(24, Math.floor(elapsed / 1200));
    if (
      roundTripped.size < paceTarget &&
      committed < state.hello.caps.max_open_positions &&
      orders.length < state.hello.caps.max_orders_per_batch
    ) {
      for (const [mint, c] of coins) {
        if (roundTripped.has(mint) || state.positions.has(mint) || pendingMints.has(mint)) continue;
        const curve = state.curves.get(mint);
        if (!curve || curve.complete) continue;
        if (curve.real_quote_reserves < 5n * SOL) continue;
        if (state.maxBuyLamports(mint) < PROBE) continue;
        if (PROBE > state.freeCashLamports()) break;
        c.probe = true; c.clips = 1; c.spent = PROBE; c.firstBuySlot = now;
        orders.push({ side: 'buy', mint, quote_lamports: PROBE, max_slippage_bps: 800 });
        break;
      }
    }

    return orders;
  },
});
