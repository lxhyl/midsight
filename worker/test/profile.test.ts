import { describe, expect, it } from "vitest";
import { shapeActivity } from "../src/address";
import { describeTokens, shapeHistory, unknownPaymentTokens, type RawTransfer, type TokenFacts } from "../src/history";
import { classify, isOnCurve, SYSTEM_PROGRAM, type RawAccount } from "../src/solana";
import { shapeToken, type RawInfoResponse, type RawTokenResponse } from "../src/token";
import forgedToken from "./fixtures/cdc-forged-token.json";
import cdc from "./fixtures/cdc-transfers.json";
import pyusd from "./fixtures/pyusd-account.json";
import wifInfo from "./fixtures/wif-info.json";
import wifToken from "./fixtures/wif-token.json";

const CDC_VICTIM = "9xTV94SRKfq3o5VHJYRyhTK5SWrUQLDja1eoKtHX3hLD";
const CDC_FAKE = "HJ7f9habMFyy1H8ZMMoQzHQ4vC48Z3ZPkTpawsfBrYEz";
const WIF = "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm";
const PYUSD = "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo";

describe("isOnCurve", () => {
  it("wallets that have signed transactions are on the curve", () => {
    expect(isOnCurve("5tCdfzYn6Tcxeuo26K6Ggs4twaR3eJZ9hegNMpX9RUr7")).toBe(true);
    expect(isOnCurve(CDC_VICTIM)).toBe(true);
    expect(isOnCurve(SYSTEM_PROGRAM)).toBe(true); // y = 0, as Solana's Pubkey::is_on_curve says
  });
  it("an associated token account, a program-derived address, is not", () => {
    expect(isOnCurve("BmgwFmPA4wC3P4nmg4Td6G6iykv8A3gD3d6kbdzppjzL")).toBe(false);
  });
});

describe("classify", () => {
  it("reads a Token-2022 mint with its authorities and extensions", () => {
    const a = classify(pyusd as RawAccount);
    expect(a.kind).toBe("mint");
    expect(a.tokenProgram).toBe("token-2022");
    expect(a.mint?.freezeAuthority).toBeTruthy();
    expect(a.mint?.extensions).toContain("permanentDelegate");
    expect(a.mint?.extensions).toContain("transferHook");
  });
  it("tells wallets, missing accounts, programs and other data apart", () => {
    const wallet: RawAccount = { lamports: 5, owner: SYSTEM_PROGRAM, executable: false, space: 0, data: ["", "base64"] };
    expect(classify(wallet).kind).toBe("wallet");
    expect(classify(null).kind).toBe("empty");
    expect(classify({ ...wallet, executable: true, owner: "BPFLoaderUpgradeab1e11111111111111111111111" }).kind).toBe("program");
    expect(classify({ ...wallet, owner: "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc", space: 653 }).kind).toBe("other");
    expect(classify({ ...wallet, space: 80 }).kind).toBe("other"); // a nonce account
  });
});

describe("shapeToken", () => {
  const account = classify({
    lamports: 1,
    owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    executable: false,
    data: { parsed: { type: "mint", info: { decimals: 6, supply: "1", mintAuthority: null, freezeAuthority: null } } },
  });
  it("combines CoinGecko's data with the chain's authorities", () => {
    const card = shapeToken(WIF, account, wifToken as RawTokenResponse, wifInfo as RawInfoResponse);
    expect(card.listed).toBe(true);
    expect(card.symbol).toBe("$WIF");
    expect(card.coingeckoId).toBe("dogwifcoin");
    expect(card.liquidityUsd).toBeGreaterThan(1_000_000);
    expect(card.holders?.top10Pct).toBeCloseTo(45.4, 1);
    expect(card.mintAuthority).toBeNull();
    expect(card.freezeAuthority).toBeNull();
    expect(card.pools).toHaveLength(3);
    expect(card.pools[0].createdAt).toBe("2023-11-20T20:10:04Z");
    expect(card.links).toBe(4); // two websites, Telegram, X
  });
  it("an unknown token is unlisted, and keeps what the chain says", () => {
    const card = shapeToken(PYUSD, classify(pyusd as RawAccount), null, null);
    expect(card.listed).toBe(false);
    expect(card.priceUsd).toBeNull();
    expect(card.freezeAuthority).toBeTruthy();
    expect(card.extensions).toContain("permanentDelegate");
    expect(card.permanentDelegate).toBeTruthy();
    expect(card.symbol).toBe("PYUSD"); // from the chain's metadata
  });
});

describe("shapeActivity", () => {
  const poisoner = "8SnDSTuTzYmBs69W39iaoGyGVjHjeuRjgegH7BEMGNKH";
  const t = (to: string, amount: string, at: string, direction: "in" | "out" = "out"): RawTransfer => ({
    tx_hash: to + amount + at,
    direction,
    token_address: "11111111111111111111111111111111",
    amount,
    amount_raw: "0",
    decimals: 9,
    block_timestamp: at,
    from_address: direction === "out" ? poisoner : to,
    to_address: direction === "out" ? to : poisoner,
  });
  it("counts dust sent and the wallets it went to, and when activity began", () => {
    const a = shapeActivity(
      poisoner,
      [
        t("a", "0.00001", "2026-12-02T00:00:00Z"),
        t("b", "0.00001", "2026-12-01T00:00:00Z"),
        t("b", "0.00001", "2026-12-02T01:00:00Z"),
        t("c", "2", "2026-12-02T02:00:00Z"),
        t("funder", "1", "2026-11-30T23:00:00Z", "in"),
      ],
      { So11111111111111111111111111111111111111112: 70 },
      30,
      true,
    );
    expect(a).toEqual({
      days: 30,
      transfers: 5,
      firstAt: "2026-11-30T23:00:00Z",
      lastAt: "2026-12-02T02:00:00Z",
      in: 1,
      out: 4,
      dustOut: 3,
      dustRecipients: 2,
      complete: true,
    });
  });
});

describe("forged payments: the Crypto.com case, before the loss", () => {
  const beforeLoss = (cdc as RawTransfer[]).filter((t) => t.block_timestamp < "2025-12-03T19:00:00Z");
  const h = shapeHistory(CDC_VICTIM, beforeLoss, { So11111111111111111111111111111111111111112: 71 }, { from: "", to: "", complete: true });
  const fake = h.counterparties.find((c) => c.address === CDC_FAKE)!;
  const mint = classify(forgedToken as RawAccount).mint!;

  it("the forged token is Token-2022 with a permanent delegate and a lookalike symbol", () => {
    expect(mint.permanentDelegate).toBe("5CQhvGkXbP7ZuhPjtVQ2odWLskX31W3NZStVJg8qwWfj");
    expect(mint.symbol).not.toBe("SOL");
    expect(mint.symbol?.normalize("NFKC")).not.toMatch(/^[\x20-\x7e]+$/); // not plain ASCII
  });

  it("every payment to the lookalike was in that token, which the attacker can move", () => {
    expect(unknownPaymentTokens(h, 100)).toContain("GiWY9kCgpiB25Lisu3vdxYMg2BfJPD1jjyjmfHtNG538");
    describeTokens(h, new Map<string, TokenFacts>([["GiWY9kCgpiB25Lisu3vdxYMg2BfJPD1jjyjmfHtNG538", { symbol: mint.symbol, permanentDelegate: mint.permanentDelegate }]]));
    expect(fake.out.count).toBe(2);
    expect(fake.out.unknownToken).toBe(2);
    expect(fake.out.delegated).toBe(2);
    expect(fake.out.unknownTokens[0].symbol).toBe(mint.symbol);
  });
});
