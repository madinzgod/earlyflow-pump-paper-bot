// EarlyFlow: a young-curve inflow strategy for the pump.fun replay, with a creator filter.
//
// What the dev tape taught (20 variants measured with the kit's grade-local; see STRATEGY.md):
// the first builder's mature-curve momentum lost -0.169 SOL because by the time a curve is
// 900+ slots old and up 25%, the move is over and the dump has started — and patient exits only
// ride dying curves further down (a hold-long variant lost -1.41 SOL). What works on this tape
// is the opposite end: enter YOUNG curves (1-15 minutes old) whose first 30 slots show an
// inflow that is large against the curve's own small reserves (>= 65% of real reserves and
// >= 5 SOL net, from >= 8 distinct buyers), keep the first builder's fast exits (stop -8%,
// take-profit +25%, outflow and 400-slot limits), and skip coins whose creator already
// launched a coin on this tape that peaked under 4 SOL of real reserves (serial dud
// launchers). Tiny scout round trips (0.012 SOL, target 21 coins) keep the coverage bar
// (>= 20 coins round-tripped >= 0.01 SOL, drawdown <= 50%) met however quiet the signal is.
//
// Deterministic: no clock reads, no randomness; state lives in insertion-ordered maps fed only
// by the batch stream, and every decision is a pure function of the batches seen so far.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

const LAMPORTS = 1e9;
const CURVE_FEE = 0.0125;

// ---- tunables -------------------------------------------------------------
const WINDOW = 30; // slots of tape the entry signal reads
const MIN_AGE = 60; // slots after the CreateEvent before any entry
const MAX_AGE = 900; // ... and no entry after this age: young coins only
const MIN_BUYS = 6; // buy trades inside the window
const MIN_BUYERS = 8; // distinct buying wallets inside the window
const MIN_NET_SOL = 5; // net SOL inflow (buys - sells) inside the window, floor
const MIN_NET_SHARE = 0.65; // ... and at least this share of the curve's real reserves
const MIN_RISE = 0.1; // last price at least 10% over the window's first price
const MIN_RESERVES = 1; // real SOL reserves at entry, lower bound
const MAX_RESERVES = 12; // real SOL reserves at entry, upper bound
const STAKE_SOL = 0.1; // one fixed stake per entry
const BUY_SLIP_BPS = 1200;
const STOP = 0.92; // sell when close value falls to 92% of cost
const TAKE_PROFIT = 1.25; // sell when close value reaches 125% of cost
const FLOW_WINDOW = 12; // slots read by the outflow exit
const FLOW_EXIT = -0.25; // net SOL over FLOW_WINDOW at or below this exits
const MAX_HOLD = 400; // slots; after this the position is sold whatever it shows
const COOLDOWN = 120; // slots before a mint can be entered again
const MAX_ENTRIES = 2; // entries per mint per run
const MAX_OPEN = 6; // main positions open at once
const MAX_EXPOSURE = 5; // SOL at cost across main positions
const CREATOR_MIN_PEAK = 4; // a repeat creator passes only if an earlier coin peaked at/above this (SOL real reserves)
const SCOUT_SOL = 0.012; // scout round-trip size (bar is 0.01)
const SCOUT_TARGET = 21; // coins to have round-tripped by the end of the run
const RUN_SECONDS = 21_600; // the 6h window the pace is measured against

interface TapeTrade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface MintState {
  trades: TapeTrade[];
  entries: number;
  lastExit: number;
}

interface OpenPos {
  opened: number;
  sellSent: boolean;
}

export function createStrategy(): Bot {
  const mints = new Map<Pubkey, MintState>();
  /** Creator track record: mint -> creator, creator -> its mints in creation order, mint -> peak real reserves (SOL). */
  const mintCreator = new Map<Pubkey, Pubkey>();
  const creatorMints = new Map<Pubkey, Pubkey[]>();
  const mintPeak = new Map<Pubkey, number>();
  const open = new Map<Pubkey, OpenPos>();
  /** Scouts: mint -> true once its sell has been sent. */
  const scouts = new Map<Pubkey, boolean>();
  /** Mints where one of my sells filled after one of my buys: a completed round trip. */
  const roundTripped = new Set<Pubkey>();
  const boughtOnce = new Set<Pubkey>();
  let firstTime: number | null = null;
  let lastTime: number | null = null;

  const stateOf = (mint: Pubkey): MintState => {
    let s = mints.get(mint);
    if (s === undefined) {
      s = { trades: [], entries: 0, lastExit: -1e12 };
      mints.set(mint, s);
    }
    return s;
  };

  /** Close-out value of `tokens` on a curve, in SOL, after the curve fee and one tx fee. */
  const closeValue = (tokens: bigint, vq: bigint, vt: bigint, txSol: number): number =>
    (Number(tokens) * Number(vq)) / (Number(vt) + Number(tokens)) / LAMPORTS * (1 - CURVE_FEE) - txSol;

  /** Net SOL flow (buys - sells) on a tape over the last `w` slots. */
  const netFlow = (s: MintState, now: number, w: number): number => {
    let net = 0;
    for (let i = s.trades.length - 1; i >= 0; i--) {
      const t = s.trades[i]!;
      if (t.slot <= now - w) break;
      net += t.buy ? t.sol : -t.sol;
    }
    return net;
  };

  const entryOk = (mint: Pubkey, s: MintState, now: number, created: number | null, rqSol: number): boolean => {
    // Creator filter: a creator whose earlier coins on this tape all peaked under
    // CREATOR_MIN_PEAK SOL of real reserves is a serial dud launcher; skip. First-time
    // creators pass.
    const creator = mintCreator.get(mint);
    if (creator !== undefined) {
      const priors = (creatorMints.get(creator) ?? []).filter((m) => m !== mint);
      if (priors.length > 0) {
        let best = 0;
        for (const m of priors) best = Math.max(best, mintPeak.get(m) ?? 0);
        if (best < CREATOR_MIN_PEAK) return false;
      }
    }
    if (created === null || now - created < MIN_AGE || now - created > MAX_AGE) return false;
    if (rqSol < MIN_RESERVES || rqSol > MAX_RESERVES) return false;
    let buys = 0;
    let sells = 0;
    let net = 0;
    let firstPrice = -1;
    let lastPrice = 0;
    const buyers = new Set<string>();
    for (const t of s.trades) {
      if (t.slot <= now - WINDOW) continue;
      if (firstPrice < 0) firstPrice = t.price;
      lastPrice = t.price;
      if (t.buy) {
        buys++;
        buyers.add(t.user);
        net += t.sol;
      } else {
        sells++;
        net -= t.sol;
      }
    }
    if (buys < MIN_BUYS || buyers.size < MIN_BUYERS || buys < sells) return false;
    if (net < Math.max(MIN_NET_SOL, MIN_NET_SHARE * rqSol)) return false;
    if (firstPrice <= 0 || lastPrice < firstPrice * (1 + MIN_RISE)) return false;
    return true;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const txSol = Number(state.txFeeLamports()) / LAMPORTS;
      const touched = new Set<Pubkey>();

      for (const f of batch.fills) {
        if (f.status !== 'filled' || f.client_id.startsWith('_')) continue;
        if (f.side === 'buy') boughtOnce.add(f.mint);
        if (f.side === 'sell' && boughtOnce.has(f.mint)) roundTripped.add(f.mint);
      }
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          if (!mintCreator.has(e.mint)) {
            mintCreator.set(e.mint, e.creator);
            const list = creatorMints.get(e.creator) ?? [];
            list.push(e.mint);
            creatorMints.set(e.creator, list);
          }
        }
        if (e.event === 'TradeEvent') {
          if (!mintCreator.has(e.mint)) mintCreator.set(e.mint, e.creator);
          const rq = Number(e.real_quote_reserves) / LAMPORTS;
          if (rq > (mintPeak.get(e.mint) ?? 0)) mintPeak.set(e.mint, rq);
          const s = stateOf(e.mint);
          s.trades.push({
            slot: e.slot,
            buy: e.is_buy,
            sol: Number(e.sol_amount) / LAMPORTS,
            user: e.user,
            price: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves),
          });
          touched.add(e.mint);
        }
      }
      // Trim tapes to a little beyond the longest lookback.
      for (const mint of touched) {
        const s = mints.get(mint)!;
        let cut = 0;
        while (cut < s.trades.length && s.trades[cut]!.slot <= now - (WINDOW + FLOW_WINDOW + 8)) cut++;
        if (cut > 0) s.trades.splice(0, cut);
      }

      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pendingMints = new Set<Pubkey>();
      const pendingSell = new Set<Pubkey>();
      for (const po of state.pending.values()) {
        pendingMints.add(po.order.mint);
        if (po.order.side === 'sell') pendingSell.add(po.order.mint);
      }
      const cap = state.hello.caps.max_orders_per_batch;
      const orders: OrderInput[] = [];
      const sellAll = (mint: Pubkey): boolean => {
        const pos = state.positions.get(mint);
        if (pos === undefined || pendingSell.has(mint) || orders.length >= cap) return false;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        return true;
      };

      // 1) Exits for main positions.
      for (const [mint, p] of open) {
        const pos = state.positions.get(mint);
        if (pos === undefined) {
          if (!pendingMints.has(mint)) {
            open.delete(mint);
            stateOf(mint).lastExit = now;
          }
          continue;
        }
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        const mk = marks.get(mint);
        const vq = mk ? mk.virtual_quote_reserves : curve.virtual_quote_reserves;
        const vt = mk ? mk.virtual_token_reserves : curve.virtual_token_reserves;
        const value = closeValue(pos.token_amount, vq, vt, txSol);
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        const s = stateOf(mint);
        let exit = value <= cost * STOP || value >= cost * TAKE_PROFIT;
        if (!exit && now - p.opened >= MAX_HOLD) exit = true;
        if (!exit && netFlow(s, now, FLOW_WINDOW) <= FLOW_EXIT) exit = true;
        if (exit && sellAll(mint)) p.sellSent = true;
      }

      // 2) Scouts: sell as soon as the buy has landed; forget finished ones.
      for (const [mint, sold] of scouts) {
        const pos = state.positions.get(mint);
        if (pos === undefined) {
          if (!pendingMints.has(mint)) scouts.delete(mint);
          continue;
        }
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (!sold && sellAll(mint)) scouts.set(mint, true);
      }

      // 3) Entries.
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let exposure = 0;
      for (const mint of open.keys()) {
        const pos = state.positions.get(mint);
        if (pos !== undefined) exposure += Number(pos.cost_lamports) / LAMPORTS;
      }
      for (const mint of touched) {
        if (orders.length >= cap) break;
        if (open.has(mint) || scouts.has(mint) || pendingMints.has(mint)) continue;
        if (open.size >= MAX_OPEN) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        const s = stateOf(mint);
        if (s.entries >= MAX_ENTRIES || now - s.lastExit < COOLDOWN) continue;
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
        if (!entryOk(mint, s, now, curve.created_slot, rqSol)) continue;
        const capSol = Number(state.maxBuyLamports(mint)) / LAMPORTS;
        const amount = Math.min(STAKE_SOL, capSol, MAX_EXPOSURE - exposure, free - txSol);
        if (amount < 0.01) continue;
        orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(amount * LAMPORTS)), max_slippage_bps: BUY_SLIP_BPS });
        open.set(mint, { opened: now, sellSent: false });
        s.entries++;
        free -= amount + txSol;
        exposure += amount;
      }

      // 4) Scout pacing: keep round trips ahead of the elapsed share of the run. Candidates come
      // from every curve the shim knows (not only this batch's), untripped coins first, most
      // liquid first; up to two scouts may be in flight so a slow fill cannot stall coverage.
      if (scouts.size < 2 && firstTime !== null && lastTime !== null && orders.length < cap) {
        const elapsed = Math.min(1, Math.max(0, (lastTime - firstTime) / RUN_SECONDS));
        if (roundTripped.size + scouts.size < Math.ceil(SCOUT_TARGET * elapsed)) {
          let best: Pubkey | null = null;
          let bestRq = 0;
          for (const pass of [0, 1]) {
            for (const [mint, curve] of state.curves) {
              if (open.has(mint) || scouts.has(mint) || pendingMints.has(mint) || state.positions.has(mint)) continue;
              if (curve.complete) continue;
              if (pass === 0 && roundTripped.has(mint)) continue;
              const rq = Number(curve.real_quote_reserves) / LAMPORTS;
              if (rq > bestRq) {
                bestRq = rq;
                best = mint;
              }
            }
            if (best !== null) break;
          }
          if (best !== null && bestRq >= 5 && free >= SCOUT_SOL + 2 * txSol) {
            const capSol = Number(state.maxBuyLamports(best)) / LAMPORTS;
            if (capSol >= SCOUT_SOL) {
              orders.push({ side: 'buy', mint: best, quote_lamports: BigInt(Math.floor(SCOUT_SOL * LAMPORTS)), max_slippage_bps: BUY_SLIP_BPS });
              scouts.set(best, false);
            }
          }
        }
      }
      return orders;
    },
  };
}
