// An address's profile: what it is on chain, how recently it became active,
// and whether it has been sending dust, the way poisoning addresses do.
import { DUST_USD, usdOf, type Prices, type RawTransfer } from "./history";
import type { Account } from "./solana";
import type { TokenCard } from "./token";

/** An address's transfers over a recent window, from CoinGecko. */
export interface Activity {
  days: number;
  transfers: number;
  /** The first and last transfer in the window: a first transfer days ago
   * in a busy window means a new address. */
  firstAt: string | null;
  lastAt: string | null;
  in: number;
  out: number;
  /** Outbound transfers worth under $0.01 or in a token without a price,
   * and how many different addresses got them: what poisoning looks like. */
  dustOut: number;
  dustRecipients: number;
  /** False when the window held more transfers than were read. */
  complete: boolean;
}

export interface Pool {
  name: string;
  dex: string | null;
  reserveUsd: number | null;
  createdAt: string | null;
}

export interface AddressProfile {
  address: string;
  /** Off the ed25519 curve: a program-derived address no one holds a key for. */
  onCurve: boolean;
  /** Null when the chain could not be read. */
  account: Account | null;
  /** Null for accounts that are not personal (tokens, programs, pools) or when CoinGecko failed. */
  activity: Activity | null;
  /** Set when CoinGecko knows the address as a liquidity pool. */
  pool: Pool | null;
  /** Set when the address is a token mint. */
  token: TokenCard | null;
  /** Sources that failed, so the app can say what it could not check. */
  unavailable: ("rpc" | "coingecko")[];
}

export function shapeActivity(address: string, transfers: RawTransfer[], prices: Prices, days: number, complete: boolean): Activity {
  const times = transfers.map((t) => t.block_timestamp).sort();
  const recipients = new Set<string>();
  let out = 0;
  let dustOut = 0;
  for (const t of transfers) {
    if (t.direction !== "out" || t.from_address !== address || t.to_address === address) continue;
    out++;
    const usd = usdOf(t, prices);
    if (usd === null || usd < DUST_USD) {
      dustOut++;
      recipients.add(t.to_address);
    }
  }
  return {
    days,
    transfers: transfers.length,
    firstAt: times[0] ?? null,
    lastAt: times[times.length - 1] ?? null,
    in: transfers.filter((t) => t.direction === "in").length,
    out,
    dustOut,
    dustRecipients: recipients.size,
    complete,
  };
}
