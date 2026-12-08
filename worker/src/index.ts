// midsight-api: serves CoinGecko and Solana data to the Midsight app. It
// gives data, not verdicts: the rules run in the app. Addresses travel in
// POST bodies, never in URLs, and are not logged.
import { shapeActivity, type AddressProfile } from "./address";
import { isAddress } from "./base58";
import { CoinGecko, CoinGeckoError } from "./coingecko";
import { describeTokens, shapeHistory, tokensToPrice, unknownPaymentTokens, type History, type TokenFacts } from "./history";
import { clientKey, fromBrowser, mediaType } from "./limits";
import { classify, isOnCurve, RpcError, SolanaRpc, type Account } from "./solana";
import { shapeToken, type TokenCard } from "./token";

const VERSION = "0.4.0";
const DAY = 86_400_000;
const TTL = 60; // seconds that answers are cached
/** Tokens without a price looked up on chain per history request (one RPC call). */
const MAX_TOKEN_FACTS = 100;
/** Days of an address's transfers read for its profile. */
const ACTIVITY_DAYS = 30;
/** The site may read /v1/health to show the API's status; nothing else is open to browsers. */
const SITE_ORIGINS = new Set(["https://midsight.app", "https://www.midsight.app"]);

type Source = "rpc" | "coingecko";

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function json(body: unknown, status = 200, headers: HeadersInit = {}): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store", ...headers } });
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  if (mediaType(request) !== "application/json") throw new HttpError(415, "send application/json");
  const lengthHeader = request.headers.get("content-length");
  if (lengthHeader === null) throw new HttpError(411, "send content-length");
  if (Number(lengthHeader) > 2048) throw new HttpError(413, "body too large");
  const text = await request.text();
  if (text.length > 2048) throw new HttpError(413, "body too large");
  try {
    const v: unknown = JSON.parse(text);
    if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw new HttpError(400, "invalid JSON");
}

/** Serves an answer from the edge cache, or builds it and caches it for TTL
 * seconds. Clients are told not to keep it, and not whether it was cached. */
async function cached(ctx: ExecutionContext, key: string, build: () => Promise<unknown>): Promise<Response> {
  const cache = caches.default;
  const req = new Request(`https://cache.midsight.internal/${VERSION}${key}`);
  const hit = await cache.match(req);
  const headers = { "content-type": "application/json", "cache-control": "no-store" };
  if (hit) return new Response(hit.body, { headers });
  const body = JSON.stringify(await build());
  ctx.waitUntil(
    cache.put(req, new Response(body, { headers: { "content-type": "application/json", "cache-control": `public, max-age=${TTL}` } })),
  );
  return new Response(body, { headers });
}

/** Runs a lookup whose failure should not fail the answer: it returns null
 * and marks its source unavailable, so the app can say what went unchecked. */
async function optional<T>(source: Source, unavailable: Set<Source>, f: () => Promise<T>): Promise<T | null> {
  try {
    return await f();
  } catch (err) {
    let status: number;
    if (err instanceof RpcError) status = err.code;
    else if (err instanceof CoinGeckoError) status = err.status;
    else throw err;
    unavailable.add(source);
    console.log(JSON.stringify({ event: "upstream_error", source, status }));
    return null;
  }
}

function addressField(body: Record<string, unknown>, field: string): string {
  const v = body[field];
  if (!isAddress(v)) throw new HttpError(400, `${field} must be a Solana address`);
  return v;
}

/** A wallet's counterparties over the last 30 or 90 days, with the tokens
 * of possibly forged payments looked up on chain. */
async function walletHistory(env: Env, ctx: ExecutionContext, body: Record<string, unknown>): Promise<Response> {
  const wallet = addressField(body, "wallet");
  const days = body.days === 90 ? 90 : 30;
  return cached(ctx, `/v1/wallet/history/${wallet}/${days}`, async () => {
    const cg = new CoinGecko(env.COINGECKO_API_KEY, env.COINGECKO_BASE, budget(env));
    const rpc = new SolanaRpc(env.SOLANA_RPC_URL);
    const unavailable = new Set<Source>();
    // An address with no account on chain holds nothing; its last 30 days
    // are enough, and they keep made-up addresses cheap.
    const account = await readAccount(rpc, wallet, unavailable);
    const reach = account?.kind === "empty" ? 30 : days;
    const to = new Date();
    const windows = Array.from({ length: reach / 30 }, (_, i) => ({
      from: new Date(to.getTime() - (i + 1) * 30 * DAY),
      to: new Date(to.getTime() - i * 30 * DAY),
    }));
    const parts = await Promise.all(windows.map((w) => cg.walletTransfers(wallet, w.from, w.to)));
    // Neighbouring windows share their boundary minute.
    const seen = new Set<string>();
    const transfers = parts
      .flatMap((p) => p.transfers)
      .filter((t) => {
        const k = `${t.tx_hash}|${t.token_address}|${t.from_address}|${t.to_address}|${t.amount_raw}`;
        return seen.has(k) ? false : (seen.add(k), true);
      });
    const prices = transfers.length ? await cg.tokenPrices(tokensToPrice(transfers)) : {};
    const history: History = shapeHistory(wallet, transfers, prices, {
      from: new Date(to.getTime() - reach * DAY).toISOString(),
      to: to.toISOString(),
      complete: parts.every((p) => p.complete),
    });
    // What the chain says about the tokens without a price used in payments.
    const mints = unknownPaymentTokens(history, MAX_TOKEN_FACTS);
    const raws = mints.length ? await optional("rpc", unavailable, () => rpc.accounts(mints)) : null;
    if (raws) {
      const facts = new Map<string, TokenFacts>();
      raws.forEach((raw, i) => {
        const m = classify(raw).mint;
        if (m) facts.set(mints[i], { symbol: m.symbol, permanentDelegate: m.permanentDelegate });
      });
      describeTokens(history, facts);
    }
    console.log(JSON.stringify({ event: "wallet_history", days, transfers: transfers.length, cgCalls: cg.calls, rpcCalls: rpc.calls }));
    return { ...history, unavailable: [...unavailable] };
  });
}

async function tokenCard(cg: CoinGecko, mint: string, account: Account | null, unavailable: Set<Source>): Promise<TokenCard> {
  const [token, info] = await Promise.all([
    optional("coingecko", unavailable, () => cg.token(mint)),
    optional("coingecko", unavailable, () => cg.tokenInfo(mint)),
  ]);
  return shapeToken(mint, account, token, info);
}

async function readAccount(rpc: SolanaRpc, a: string, unavailable: Set<Source>): Promise<Account | null> {
  const raw = await optional("rpc", unavailable, async () => ({ value: await rpc.accountInfo(a) }));
  return raw ? classify(raw.value) : null;
}

/** What an address is: account type, activity, dust sending, pool or token. */
async function addressProfile(env: Env, ctx: ExecutionContext, body: Record<string, unknown>): Promise<Response> {
  const a = addressField(body, "address");
  return cached(ctx, `/v1/address/${a}`, async () => {
    const cg = new CoinGecko(env.COINGECKO_API_KEY, env.COINGECKO_BASE, budget(env));
    const rpc = new SolanaRpc(env.SOLANA_RPC_URL);
    const unavailable = new Set<Source>();
    const account = await readAccount(rpc, a, unavailable);
    const profile: AddressProfile = {
      address: a,
      onCurve: isOnCurve(a),
      account,
      activity: null,
      pool: null,
      token: null,
      unavailable: [],
    };
    if (account?.kind === "mint") {
      profile.token = await tokenCard(cg, a, account, unavailable);
    } else {
      // Activity and dust sending are read for addresses that could be someone's wallet.
      const personal = !account || account.kind === "wallet" || account.kind === "empty";
      const [activity, pool] = await Promise.all([
        personal
          ? optional("coingecko", unavailable, async () => {
              const to = new Date();
              const { transfers, complete } = await cg.walletTransfers(a, new Date(to.getTime() - ACTIVITY_DAYS * DAY), to, 1);
              const outs = transfers.filter((t) => t.direction === "out");
              const prices = outs.length ? await cg.tokenPrices(tokensToPrice(outs)) : {};
              return shapeActivity(a, transfers, prices, ACTIVITY_DAYS, complete);
            })
          : null,
        account?.kind === "other" ? optional("coingecko", unavailable, () => cg.pool(a)) : null,
      ]);
      profile.activity = activity;
      if (pool) {
        const at = pool.data.attributes;
        const reserve = Number(at.reserve_in_usd);
        profile.pool = {
          name: typeof at.name === "string" ? at.name : "",
          dex: pool.data.relationships?.dex?.data?.id ?? null,
          reserveUsd: Number.isFinite(reserve) ? reserve : null,
          createdAt: typeof at.pool_created_at === "string" ? at.pool_created_at : null,
        };
      }
    }
    profile.unavailable = [...unavailable];
    console.log(JSON.stringify({ event: "address", kind: account?.kind ?? "unknown", cgCalls: cg.calls, rpcCalls: rpc.calls }));
    return profile;
  });
}

/** Spends one CoinGecko call from this location's budget, shared by every
 * client, so no mix of clients can use up the plan. */
function budget(env: Env): () => Promise<boolean> {
  return async () => (await env.COINGECKO_BUDGET.limit({ key: "coingecko" })).success;
}

async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const { pathname, protocol } = new URL(request.url);
  // `npm run dev` sets ALLOW_HTTP; the deployed Worker answers https only.
  const allowHttp = (env as Env & { ALLOW_HTTP?: string }).ALLOW_HTTP === "true";
  if (protocol !== "https:" && !allowHttp) throw new HttpError(403, "use https");
  if (pathname === "/v1/health" && (request.method === "GET" || request.method === "HEAD")) {
    const origin = request.headers.get("origin");
    const cors: Record<string, string> = origin && SITE_ORIGINS.has(origin) ? { "access-control-allow-origin": origin } : {};
    return json({ ok: true, service: "midsight-api", version: VERSION }, 200, { ...cors, vary: "origin" });
  }
  if (request.method !== "POST" || (pathname !== "/v1/wallet/history" && pathname !== "/v1/address")) {
    throw new HttpError(404, "not found");
  }
  // Only the app posts here. A web page could make its visitors' browsers
  // post without reading the answer, each from its own address.
  if (fromBrowser(request)) throw new HttpError(403, "not for browsers");

  const key = clientKey(request.headers.get("cf-connecting-ip"));
  if (!(await env.LIMITER.limit({ key })).success) throw new HttpError(429, "slow down");
  if (pathname === "/v1/wallet/history" && !(await env.HISTORY_LIMITER.limit({ key })).success) {
    throw new HttpError(429, "slow down");
  }

  const body = await readJson(request);
  return pathname === "/v1/wallet/history" ? walletHistory(env, ctx, body) : addressProfile(env, ctx, body);
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    try {
      return await route(request, env, ctx);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      if (err instanceof CoinGeckoError) {
        console.log(JSON.stringify({ event: "coingecko_error", status: err.status, path: err.path }));
        return json({ error: "upstream", source: "coingecko", status: err.status }, err.status === 429 ? 503 : 502);
      }
      if (err instanceof RpcError) {
        console.log(JSON.stringify({ event: "rpc_error", code: err.code, method: err.method }));
        return json({ error: "upstream", source: "rpc" }, 502);
      }
      // The name only: a message can quote an upstream body, and bodies hold addresses.
      console.log(JSON.stringify({ event: "error", name: err instanceof Error ? err.name : typeof err }));
      return json({ error: "internal" }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
