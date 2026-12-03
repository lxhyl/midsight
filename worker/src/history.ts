// Turns a wallet's CoinGecko transfers into what Midsight's rules need:
// one entry per counterparty, with how it first appeared, what was paid to
// it, and how much dust it sent. The rules themselves run in the app.

/** A transfer as CoinGecko's wallet token transfers endpoint returns it. */
export interface RawTransfer {
  tx_hash: string;
  direction: "in" | "out";
  token_address: string;
  amount: string | null;
  amount_raw: string;
  decimals: number | null;
  block_timestamp: string;
  from_address: string;
  to_address: string;
  symbol?: string | null;
}

/** Native SOL, as CoinGecko lists it, and the mint its price is quoted under. */
export const NATIVE_SOL = "11111111111111111111111111111111";
export const WRAPPED_SOL = "So11111111111111111111111111111111111111112";
/** Inbound transfers worth less than this, or in a token without a price, are dust. */
export const DUST_USD = 0.01;
/** Unknown-token payments kept per counterparty, for the signer check. */
const MAX_TXS = 5;

/** Prices in USD by token address; a missing token has no known price. */
export type Prices = Record<string, number>;

export interface Counterparty {
  address: string;
  /** How the counterparty first appeared in the window. */
  first: { at: string; direction: "in" | "out"; usd: number | null; dust: boolean; tx: string };
  lastAt: string;
  in: { count: number; dust: number; usd: number };
  out: {
    count: number;
    usd: number;
    /** Payments in tokens without a CoinGecko price: possibly forged. */
    unknownToken: number;
    unknownTxs: string[];
    /** Those tokens, as the chain describes them (see describeTokens). */
    unknownTokens: UnknownToken[];
    /** Payments in tokens whose permanent delegate is someone other than
     * the wallet: that delegate can move them out of the wallet without
     * its signature, which is how forged payments are made. */
    delegated: number;
  };
}

export interface UnknownToken {
  mint: string;
  count: number;
  /** The symbol on chain (Token-2022 metadata) or from CoinGecko's transfer. */
  symbol: string | null;
  /** Token-2022's permanent delegate, null if none or not read. */
  permanentDelegate: string | null;
}

export interface History {
  wallet: string;
  from: string;
  to: string;
  transfers: number;
  /** False when CoinGecko had more pages than were fetched. */
  complete: boolean;
  counterparties: Counterparty[];
  source: "CoinGecko";
}

export function amountOf(t: RawTransfer): number {
  if (t.amount != null) return Number(t.amount);
  const d = t.decimals ?? 0;
  return Number(t.amount_raw) / 10 ** d;
}

export function priceKey(token: string): string {
  return token === NATIVE_SOL ? WRAPPED_SOL : token;
}

export function usdOf(t: RawTransfer, prices: Prices): number | null {
  const p = prices[priceKey(t.token_address)];
  return p === undefined ? null : amountOf(t) * p;
}

/** The token addresses whose prices shapeHistory needs. */
export function tokensToPrice(transfers: RawTransfer[]): string[] {
  return [...new Set(transfers.map((t) => priceKey(t.token_address)))];
}

export function shapeHistory(
  wallet: string,
  transfers: RawTransfer[],
  prices: Prices,
  window: { from: string; to: string; complete: boolean },
): History {
  const sorted = [...transfers].sort((a, b) => a.block_timestamp.localeCompare(b.block_timestamp));
  const byAddress = new Map<string, Counterparty>();
  for (const t of sorted) {
    const other = t.direction === "in" ? t.from_address : t.to_address;
    if (!other || other === wallet) continue;
    const usd = usdOf(t, prices);
    const dust = usd === null || usd < DUST_USD;
    let c = byAddress.get(other);
    if (!c) {
      c = {
        address: other,
        first: { at: t.block_timestamp, direction: t.direction, usd, dust, tx: t.tx_hash },
        lastAt: t.block_timestamp,
        in: { count: 0, dust: 0, usd: 0 },
        out: { count: 0, usd: 0, unknownToken: 0, unknownTxs: [], unknownTokens: [], delegated: 0 },
      };
      byAddress.set(other, c);
    }
    c.lastAt = t.block_timestamp;
    if (t.direction === "in") {
      c.in.count++;
      if (dust) c.in.dust++;
      c.in.usd += usd ?? 0;
    } else {
      c.out.count++;
      c.out.usd += usd ?? 0;
      if (usd === null) {
        c.out.unknownToken++;
        if (c.out.unknownTxs.length < MAX_TXS && !c.out.unknownTxs.includes(t.tx_hash)) c.out.unknownTxs.push(t.tx_hash);
        const known = c.out.unknownTokens.find((u) => u.mint === t.token_address);
        if (known) known.count++;
        else if (c.out.unknownTokens.length < MAX_TXS) {
          c.out.unknownTokens.push({ mint: t.token_address, count: 1, symbol: t.symbol || null, permanentDelegate: null });
        }
      }
    }
  }
  const counterparties = [...byAddress.values()].sort((a, b) => b.lastAt.localeCompare(a.lastAt));
  return { wallet, ...window, transfers: transfers.length, counterparties, source: "CoinGecko" };
}

/** The tokens without a price that were used in payments, most used first. */
export function unknownPaymentTokens(history: History, max: number): string[] {
  const uses = new Map<string, number>();
  for (const c of history.counterparties) {
    for (const u of c.out.unknownTokens) uses.set(u.mint, (uses.get(u.mint) ?? 0) + u.count);
  }
  return [...uses.entries()].sort((a, b) => b[1] - a[1]).slice(0, max).map(([m]) => m);
}

/** What the chain says about a token without a price. */
export interface TokenFacts {
  symbol: string | null;
  permanentDelegate: string | null;
}

/** Fills in the chain's facts about unknown tokens and counts payments the
 * wallet need not have signed. */
export function describeTokens(history: History, facts: Map<string, TokenFacts>): void {
  for (const c of history.counterparties) {
    c.out.delegated = 0;
    for (const u of c.out.unknownTokens) {
      const f = facts.get(u.mint);
      if (!f) continue;
      if (f.symbol) u.symbol = f.symbol;
      u.permanentDelegate = f.permanentDelegate;
      if (f.permanentDelegate && f.permanentDelegate !== history.wallet) c.out.delegated += u.count;
    }
  }
}
