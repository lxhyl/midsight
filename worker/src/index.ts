// midsight-api: serves CoinGecko and Solana data to the Midsight app. It
// gives data, not verdicts: the rules run in the app. Addresses travel in
// POST bodies, never in URLs, and are not logged.
import { isAddress } from "./base58";
import { CoinGecko, CoinGeckoError } from "./coingecko";
import { shapeHistory, tokensToPrice, type History } from "./history";

const VERSION = "0.1.0";
/** The site may read /v1/health to show the API's status; nothing else is open to browsers. */
const SITE_ORIGINS = new Set(["https://midsight.app", "https://www.midsight.app"]);
const DAY = 86_400_000;
const HISTORY_TTL = 60; // seconds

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
  if (!request.headers.get("content-type")?.includes("application/json")) {
    throw new HttpError(415, "send application/json");
  }
  const len = Number(request.headers.get("content-length") ?? "0");
  if (len > 2048) throw new HttpError(413, "body too large");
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

/** A wallet's counterparties over the last 30 or 90 days, cached a minute. */
async function walletHistory(env: Env, ctx: ExecutionContext, body: Record<string, unknown>): Promise<Response> {
  const wallet = body.wallet;
  if (!isAddress(wallet)) throw new HttpError(400, "wallet must be a Solana address");
  const days = body.days === 90 ? 90 : 30;

  const cache = caches.default;
  const key = new Request(`https://cache.midsight.internal/v1/wallet/history/${wallet}/${days}`);
  const hit = await cache.match(key);
  if (hit) return new Response(hit.body, { headers: { ...Object.fromEntries(hit.headers), "x-midsight-cache": "hit" } });

  const cg = new CoinGecko(env.COINGECKO_API_KEY, env.COINGECKO_BASE);
  const to = new Date();
  const windows = Array.from({ length: days / 30 }, (_, i) => ({
    from: new Date(to.getTime() - (i + 1) * 30 * DAY),
    to: new Date(to.getTime() - i * 30 * DAY),
  }));
  const parts = await Promise.all(windows.map((w) => cg.walletTransfers(wallet, w.from, w.to)));
  const transfers = parts.flatMap((p) => p.transfers);
  const prices = transfers.length ? await cg.tokenPrices(tokensToPrice(transfers)) : {};
  const history: History = shapeHistory(wallet, transfers, prices, {
    from: windows[windows.length - 1].from.toISOString(),
    to: to.toISOString(),
    complete: parts.every((p) => p.complete),
  });
  console.log(JSON.stringify({ event: "wallet_history", days, transfers: transfers.length, cgCalls: cg.calls }));

  const res = json(history, 200, { "cache-control": `public, max-age=${HISTORY_TTL}` });
  ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

async function route(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === "/v1/health" && request.method === "GET") {
    const origin = request.headers.get("origin");
    const cors: Record<string, string> = origin && SITE_ORIGINS.has(origin) ? { "access-control-allow-origin": origin } : {};
    return json({ ok: true, service: "midsight-api", version: VERSION }, 200, { ...cors, vary: "origin" });
  }
  if (request.method !== "POST") throw new HttpError(404, "not found");

  const ip = request.headers.get("cf-connecting-ip") ?? "local";
  const { success } = await env.LIMITER.limit({ key: ip });
  if (!success) throw new HttpError(429, "slow down");

  const body = await readJson(request);
  switch (pathname) {
    case "/v1/wallet/history":
      return walletHistory(env, ctx, body);
    case "/v1/address":
    case "/v1/token":
      throw new HttpError(501, "not implemented yet");
    default:
      throw new HttpError(404, "not found");
  }
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    try {
      return await route(request, env, ctx);
    } catch (err) {
      if (err instanceof HttpError) return json({ error: err.message }, err.status);
      if (err instanceof CoinGeckoError) {
        console.log(JSON.stringify({ event: "coingecko_error", status: err.status, path: err.path }));
        return json({ error: "upstream", status: err.status }, err.status === 429 ? 503 : 502);
      }
      console.log(JSON.stringify({ event: "error", message: err instanceof Error ? err.message : String(err) }));
      return json({ error: "internal" }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
