// Solana RPC calls Midsight needs, and what an address is on chain.
import { decode } from "./base58";

export const SYSTEM_PROGRAM = "11111111111111111111111111111111";
export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

const TIMEOUT_MS = 15_000;

/** code is the HTTP status, the JSON-RPC error code, or 0 when the node could not be reached. */
export class RpcError extends Error {
  constructor(
    readonly code: number,
    readonly method: string,
  ) {
    super(`RPC ${method} ${code}`);
  }
}

export class SolanaRpc {
  /** Calls made, for logging. */
  calls = 0;

  constructor(private readonly url: string) {}

  async call<T>(method: string, params: unknown[]): Promise<T> {
    this.calls++;
    let res: Response;
    try {
      res = await fetch(this.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new RpcError(0, method); // network failure or timeout
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new RpcError(res.status, method);
    }
    let body: { result?: T; error?: { code: number } };
    try {
      body = await res.json();
    } catch {
      throw new RpcError(0, method); // a cut or garbled body
    }
    if (body.error) throw new RpcError(body.error.code, method);
    return body.result as T;
  }

  async accountInfo(address: string): Promise<RawAccount | null> {
    const r = await this.call<{ value: RawAccount | null }>("getAccountInfo", [
      address,
      { encoding: "jsonParsed", commitment: "confirmed" },
    ]);
    return r.value;
  }

  /** Several accounts at once, up to 100, in the order asked. */
  async accounts(addresses: string[]): Promise<(RawAccount | null)[]> {
    if (addresses.length === 0) return [];
    const r = await this.call<{ value: (RawAccount | null)[] }>("getMultipleAccounts", [
      addresses.slice(0, 100),
      { encoding: "jsonParsed", commitment: "confirmed" },
    ]);
    return r.value;
  }
}

/** An account as getAccountInfo returns it with jsonParsed encoding. */
export interface RawAccount {
  lamports: number;
  owner: string;
  executable: boolean;
  space?: number;
  data: { program?: string; parsed?: { type?: string; info?: Record<string, unknown> } } | [string, string];
}

export type AccountKind = "wallet" | "empty" | "mint" | "token_account" | "program" | "other";

export interface MintInfo {
  decimals: number;
  supply: string;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  extensions: string[];
  /** Token-2022: who can move or burn anyone's tokens of this mint. */
  permanentDelegate: string | null;
  /** Token-2022 metadata, when the mint carries it. */
  name: string | null;
  symbol: string | null;
}

export interface Account {
  /** wallet: owned by the System Program with no data. empty: no account
   * (never funded, or closed). other: data owned by some program, such as
   * a pool, a vault or a nonce account. */
  kind: AccountKind;
  owner: string | null;
  lamports: number;
  tokenProgram: "spl-token" | "token-2022" | null;
  mint: MintInfo | null;
  tokenAccount: { mint: string; owner: string; state: string; extensions: string[] } | null;
}

type Extension = { extension: string; state?: Record<string, unknown> };

function extensions(info: Record<string, unknown>): Extension[] {
  const ext = info.extensions;
  if (!Array.isArray(ext)) return [];
  return ext.filter((e): e is Extension => !!e && typeof e === "object" && typeof (e as { extension?: unknown }).extension === "string");
}

function extensionNames(info: Record<string, unknown>): string[] {
  return extensions(info).map((e) => e.extension);
}

function extensionState(info: Record<string, unknown>, name: string): Record<string, unknown> | null {
  return extensions(info).find((e) => e.extension === name)?.state ?? null;
}

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

export function classify(raw: RawAccount | null): Account {
  if (!raw) return { kind: "empty", owner: null, lamports: 0, tokenProgram: null, mint: null, tokenAccount: null };
  const base = { owner: raw.owner, lamports: raw.lamports, tokenProgram: null, mint: null, tokenAccount: null };
  if (raw.executable) return { ...base, kind: "program" };
  const parsed = Array.isArray(raw.data) ? undefined : raw.data.parsed;
  const tokenProgram = raw.owner === TOKEN_PROGRAM ? "spl-token" : raw.owner === TOKEN_2022_PROGRAM ? "token-2022" : null;
  if (tokenProgram && parsed?.info) {
    const info = parsed.info;
    if (parsed.type === "mint") {
      return {
        ...base,
        kind: "mint",
        tokenProgram,
        mint: {
          decimals: Number(info.decimals ?? 0),
          supply: String(info.supply ?? "0"),
          mintAuthority: str(info.mintAuthority),
          freezeAuthority: str(info.freezeAuthority),
          extensions: extensionNames(info),
          permanentDelegate: str(extensionState(info, "permanentDelegate")?.delegate),
          name: str(extensionState(info, "tokenMetadata")?.name),
          symbol: str(extensionState(info, "tokenMetadata")?.symbol),
        },
      };
    }
    if (parsed.type === "account") {
      return {
        ...base,
        kind: "token_account",
        tokenProgram,
        tokenAccount: {
          mint: str(info.mint) ?? "",
          owner: str(info.owner) ?? "",
          state: str(info.state) ?? "",
          extensions: extensionNames(info),
        },
      };
    }
  }
  if (raw.owner === SYSTEM_PROGRAM && (raw.space ?? 0) === 0) return { ...base, kind: "wallet" };
  return { ...base, kind: "other" };
}

// Ed25519 point decompression, as Solana's Pubkey::is_on_curve does it
// (curve25519-dalek): an address is on the curve when some x satisfies the
// curve equation for its y. Program-derived addresses are off the curve:
// no private key exists for them, so no one can sign for them.
const P = 2n ** 255n - 19n;
const mod = (a: bigint) => {
  const r = a % P;
  return r >= 0n ? r : r + P;
};
function pow(b: bigint, e: bigint): bigint {
  let r = 1n;
  b = mod(b);
  while (e > 0n) {
    if (e & 1n) r = (r * b) % P;
    b = (b * b) % P;
    e >>= 1n;
  }
  return r;
}
const D = mod(-121665n * pow(121666n, P - 2n));

export function isOnCurve(address: string): boolean {
  const key = decode(address);
  if (!key || key.length !== 32) return false;
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(i === 31 ? key[i] & 0x7f : key[i]);
  y = mod(y);
  const y2 = (y * y) % P;
  const u = mod(y2 - 1n);
  const v = mod(D * y2 + 1n);
  const x2 = (u * pow(v, P - 2n)) % P;
  return x2 === 0n || pow(x2, (P - 1n) / 2n) === 1n;
}
