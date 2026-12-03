// A small client for the CoinGecko Pro API endpoints Midsight uses.
import type { Prices, RawTransfer } from "./history";
import type { RawInfoResponse, RawTokenResponse } from "./token";

export class CoinGeckoError extends Error {
  constructor(
    readonly status: number,
    readonly path: string,
  ) {
    super(`CoinGecko ${status}`);
  }
}

const TIMEOUT_MS = 25_000;
const PRICE_BATCH = 50;

export class CoinGecko {
  /** Calls made, for logging and credit accounting. */
  calls = 0;

  constructor(
    private readonly key: string,
    private readonly base: string,
  ) {}

  async get<T>(path: string, params: Record<string, string> = {}): Promise<T> {
    const url = new URL(this.base + path);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    this.calls++;
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { accept: "application/json", "x-cg-pro-api-key": this.key },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      // Network failure or timeout: status 0. The path names the endpoint only.
      throw new CoinGeckoError(0, path.replace(/\/(wallets|tokens|pools|token_price)\/[^/]+/, "/$1/:a"));
    }
    if (!res.ok) {
      await res.body?.cancel();
      // The path names the endpoint without the address it was asked about.
      throw new CoinGeckoError(res.status, path.replace(/\/(wallets|tokens|pools|token_price)\/[^/]+/, "/$1/:a"));
    }
    return res.json<T>();
  }

  /** Like get, but a 404 (CoinGecko does not know the address) is null. */
  async getOrNull<T>(path: string, params: Record<string, string> = {}): Promise<T | null> {
    try {
      return await this.get<T>(path, params);
    } catch (err) {
      if (err instanceof CoinGeckoError && err.status === 404) return null;
      throw err;
    }
  }

  /** A token's market data, with its top pools included. */
  token(mint: string): Promise<RawTokenResponse | null> {
    return this.getOrNull(`/onchain/networks/solana/tokens/${mint}`, { include: "top_pools" });
  }

  /** A token's info: holders, authorities, GeckoTerminal score, links. */
  tokenInfo(mint: string): Promise<RawInfoResponse | null> {
    return this.getOrNull(`/onchain/networks/solana/tokens/${mint}/info`);
  }

  /** A liquidity pool, or null if the address is not one CoinGecko knows. */
  pool(address: string): Promise<{
    data: { attributes: Record<string, unknown>; relationships?: { dex?: { data?: { id?: string } } } };
  } | null> {
    return this.getOrNull(`/onchain/networks/solana/pools/${address}`);
  }

  /** Transfers of a wallet between from and to (at most 30 days apart). */
  async walletTransfers(
    wallet: string,
    from: Date,
    to: Date,
    maxPages = 3,
  ): Promise<{ transfers: RawTransfer[]; complete: boolean }> {
    const transfers: RawTransfer[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < maxPages; page++) {
      const params: Record<string, string> = {
        from: from.toISOString().slice(0, 16),
        to: to.toISOString().slice(0, 16),
        per_page: "300",
      };
      if (cursor) params.cursor = cursor;
      const body = await this.get<{ data: { attributes: RawTransfer }[]; meta?: { next_cursor?: string | null } }>(
        `/onchain/networks/solana/wallets/${wallet}/transfers`,
        params,
      );
      for (const d of body.data) transfers.push(d.attributes);
      cursor = body.meta?.next_cursor ?? null;
      if (!cursor) return { transfers, complete: true };
    }
    return { transfers, complete: false };
  }

  /** USD prices of Solana tokens; tokens without a price are left out. */
  async tokenPrices(tokens: string[]): Promise<Prices> {
    const prices: Prices = {};
    for (let i = 0; i < tokens.length; i += PRICE_BATCH) {
      const batch = tokens.slice(i, i + PRICE_BATCH);
      const body = await this.get<{ data: { attributes: { token_prices: Record<string, string | null> } } }>(
        `/onchain/simple/networks/solana/token_price/${batch.join(",")}`,
      );
      for (const [k, v] of Object.entries(body.data.attributes.token_prices)) {
        const n = v == null ? NaN : Number(v);
        if (Number.isFinite(n)) prices[k] = n;
      }
    }
    return prices;
  }
}
