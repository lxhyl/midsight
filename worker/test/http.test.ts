import { describe, expect, it } from "vitest";
import worker from "../src/index";
import { clientKey } from "../src/limits";

const allow = { limit: async () => ({ success: true }) };
const deny = { limit: async () => ({ success: false }) };
const env = (over: Record<string, unknown> = {}) =>
  ({
    COINGECKO_API_KEY: "test",
    COINGECKO_BASE: "https://cg.invalid",
    SOLANA_RPC_URL: "https://rpc.invalid",
    LIMITER: allow,
    HISTORY_LIMITER: allow,
    COINGECKO_BUDGET: allow,
    ...over,
  }) as unknown as Env;
const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;

const body = JSON.stringify({ address: "11111111111111111111111111111111" });
function post(path: string, headers: Record<string, string> = {}, init: { body?: string; url?: string } = {}) {
  const b = init.body ?? body;
  return new Request((init.url ?? "https://api.midsight.app") + path, {
    method: "POST",
    headers: { "content-type": "application/json", "content-length": String(b.length), ...headers },
    body: b,
  });
}
const call = async (req: Request, e = env()) => {
  const res = await worker.fetch!(req as Request<unknown, IncomingRequestCfProperties>, e, ctx);
  return { status: res.status, body: (await res.json().catch(() => null)) as { error?: string } | null };
};

describe("what the Worker refuses before any lookup", () => {
  it("plain http", async () => {
    expect((await call(post("/v1/address", {}, { url: "http://api.midsight.app" }))).status).toBe(403);
  });
  it("posts from a web page", async () => {
    const pages: Record<string, string>[] = [{ origin: "https://example.com" }, { "sec-fetch-mode": "no-cors" }, { "sec-fetch-site": "cross-site" }];
    for (const h of pages) {
      expect((await call(post("/v1/address", h))).status).toBe(403);
    }
  });
  it("a body that only mentions JSON in its content type", async () => {
    expect((await call(post("/v1/address", { "content-type": "text/plain; charset=application/json" }))).status).toBe(415);
  });
  it("a body without a length, or too long", async () => {
    const r = new Request("https://api.midsight.app/v1/address", { method: "POST", headers: { "content-type": "application/json" }, body });
    expect((await call(r)).status).toBe(411);
    expect((await call(post("/v1/address", { "content-length": "4096" }))).status).toBe(413);
  });
  it("routes that do not exist, including the old token route", async () => {
    expect((await call(post("/v1/token"))).status).toBe(404);
    expect((await call(new Request("https://api.midsight.app/v1/address"))).status).toBe(404);
  });
  it("a client over its limit, and history over its own limit", async () => {
    expect((await call(post("/v1/address"), env({ LIMITER: deny }))).status).toBe(429);
    const history = post("/v1/wallet/history", {}, { body: JSON.stringify({ wallet: "11111111111111111111111111111111" }) });
    expect((await call(history, env({ HISTORY_LIMITER: deny }))).status).toBe(429);
  });
  it("an address that is not one", async () => {
    const r = await call(post("/v1/address", {}, { body: JSON.stringify({ address: "hello" }) }));
    expect(r.status).toBe(400);
  });
});

describe("health", () => {
  it("answers GET and HEAD", async () => {
    expect((await call(new Request("https://api.midsight.app/v1/health"))).status).toBe(200);
    const head = await worker.fetch!(new Request("https://api.midsight.app/v1/health", { method: "HEAD" }) as Request<unknown, IncomingRequestCfProperties>, env(), ctx);
    expect(head.status).toBe(200);
  });
});

describe("clientKey", () => {
  it("counts an IPv4 address on its own", () => {
    expect(clientKey("203.0.113.7")).toBe("203.0.113.7");
  });
  it("counts an IPv6 address by its /64", () => {
    expect(clientKey("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2::/64");
    expect(clientKey("2001:db8:1:2:ffff:ffff:ffff:ffff")).toBe("2001:db8:1:2::/64");
    expect(clientKey("2001:0db8:0001:0002::")).toBe("2001:db8:1:2::/64");
    expect(clientKey("2001:db8::5")).toBe("2001:db8:0:0::/64");
  });
  it("keeps IPv4 inside IPv6 whole", () => {
    expect(clientKey("::ffff:203.0.113.7")).toBe("::ffff:203.0.113.7");
  });
  it("has a key when there is no address", () => {
    expect(clientKey(null)).toBe("unknown");
  });
});
