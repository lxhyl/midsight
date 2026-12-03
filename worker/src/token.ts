// The token quick-check card: CoinGecko's market and token data, with mint
// and freeze authorities and Token-2022 extensions read from the chain.
import type { Account } from "./solana";

export interface PoolSummary {
  name: string;
  dex: string | null;
  createdAt: string | null;
  reserveUsd: number | null;
}

export interface TokenCard {
  mint: string;
  /** CoinGecko's on-chain data knows the token. */
  listed: boolean;
  name: string | null;
  symbol: string | null;
  /** Listed on CoinGecko itself, not only seen on chain. */
  coingeckoId: string | null;
  priceUsd: number | null;
  fdvUsd: number | null;
  marketCapUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  gtScore: number | null;
  gtVerified: boolean | null;
  holders: { count: number | null; top10Pct: number | null } | null;
  honeypot: "yes" | "no" | "unknown";
  /** From the chain: who can still mint, and who can freeze holders' tokens. */
  mintAuthority: string | null;
  freezeAuthority: string | null;
  /** Token-2022: who can move anyone's tokens of this mint out of their wallet. */
  permanentDelegate: string | null;
  tokenProgram: "spl-token" | "token-2022" | null;
  extensions: string[];
  /** CoinGecko's top pools for the token, largest first. */
  pools: PoolSummary[];
  /** Website and social links CoinGecko has for it. */
  links: number;
  source: "CoinGecko";
}

export interface RawTokenResponse {
  data: { attributes: Record<string, unknown> };
  included?: { type: string; attributes: Record<string, unknown>; relationships?: { dex?: { data?: { id?: string } } } }[];
}

export interface RawInfoResponse {
  data: { attributes: Record<string, unknown> };
}

export function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" && v !== "None" ? v : null);

function bool(v: unknown): boolean | null {
  if (v === true || v === "True" || v === "true") return true;
  if (v === false || v === "False" || v === "false") return false;
  return null;
}

function honeypot(v: unknown): TokenCard["honeypot"] {
  const s = String(v).toLowerCase();
  if (s === "true" || s === "yes") return "yes";
  if (s === "false" || s === "no") return "no";
  return "unknown";
}

export function shapeToken(mint: string, account: Account | null, token: RawTokenResponse | null, info: RawInfoResponse | null): TokenCard {
  const t = token?.data.attributes ?? {};
  const i = info?.data.attributes ?? {};
  const holders = i.holders as { count?: unknown; distribution_percentage?: { top_10?: unknown } } | undefined;
  const pools = (token?.included ?? [])
    .filter((p) => p.type === "pool")
    .map((p) => ({
      name: str(p.attributes.name) ?? "",
      dex: p.relationships?.dex?.data?.id ?? null,
      createdAt: str(p.attributes.pool_created_at),
      reserveUsd: num(p.attributes.reserve_in_usd),
    }));
  const links =
    (Array.isArray(i.websites) ? i.websites.length : 0) +
    ["twitter_handle", "telegram_handle", "discord_url"].filter((k) => str(i[k]) !== null).length;
  // CoinGecko's info says "yes"/"no" for authorities; the chain is the
  // authority when we could read it.
  const authority = (chain: string | null | undefined, cg: unknown): string | null => {
    if (chain !== undefined) return chain;
    return String(cg).toLowerCase() === "yes" ? "unknown" : null;
  };
  return {
    mint,
    listed: token !== null,
    name: str(t.name) ?? str(i.name) ?? account?.mint?.name ?? null,
    symbol: str(t.symbol) ?? str(i.symbol) ?? account?.mint?.symbol ?? null,
    coingeckoId: str(t.coingecko_coin_id) ?? str(i.coingecko_coin_id),
    priceUsd: num(t.price_usd),
    fdvUsd: num(t.fdv_usd),
    marketCapUsd: num(t.market_cap_usd),
    liquidityUsd: num(t.total_reserve_in_usd),
    volume24hUsd: num((t.volume_usd as { h24?: unknown } | undefined)?.h24),
    gtScore: num(i.gt_score),
    gtVerified: bool(i.gt_verified),
    holders: holders ? { count: num(holders.count), top10Pct: num(holders.distribution_percentage?.top_10) } : null,
    honeypot: honeypot(i.is_honeypot),
    mintAuthority: authority(account?.mint ? account.mint.mintAuthority : undefined, i.mint_authority),
    freezeAuthority: authority(account?.mint ? account.mint.freezeAuthority : undefined, i.freeze_authority),
    permanentDelegate: account?.mint?.permanentDelegate ?? null,
    tokenProgram: account?.tokenProgram ?? null,
    extensions: account?.mint?.extensions ?? [],
    pools,
    links,
    source: "CoinGecko",
  };
}
