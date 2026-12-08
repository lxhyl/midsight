import { describe, expect, it } from "vitest";
import { isAddress } from "../src/base58";
import { WRAPPED_SOL, shapeHistory, tokensToPrice, type RawTransfer } from "../src/history";
import cdc from "./fixtures/cdc-transfers.json";
import gate from "./fixtures/gate-transfers.json";

// Two real poisoning cases on Solana mainnet, replayed from CoinGecko wallet transfers:
// a Gate.io deposit address (2025-11-17, 30,749.80 USDT lost) and a Crypto.com
// deposit address (2025-12-03, 1,176.73 SOL lost).
const USDT = "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB";
const prices = { [USDT]: 0.998, [WRAPPED_SOL]: 71 };
const window = { from: "2025-10-18T00:00:00Z", to: "2025-12-04T00:00:00Z", complete: true };

const GATE_VICTIM = "5tCdfzYn6Tcxeuo26K6Ggs4twaR3eJZ9hegNMpX9RUr7";
const GATE_REAL = "8SnDMnwnkKdKNtiL5Tq1Zxaf86Wig9oSNjKkW2cMGNKH";
const GATE_FAKE = "8SnDSTuTzYmBs69W39iaoGyGVjHjeuRjgegH7BEMGNKH";
const CDC_VICTIM = "9xTV94SRKfq3o5VHJYRyhTK5SWrUQLDja1eoKtHX3hLD";
const CDC_REAL = "HJ7fn4kcgekayxSSD5gEMp6d8tzgDQ4WoBvJsfsBrYEz";
const CDC_FAKE = "HJ7f9habMFyy1H8ZMMoQzHQ4vC48Z3ZPkTpawsfBrYEz";

describe("isAddress", () => {
  it("accepts addresses", () => {
    for (const a of [GATE_REAL, GATE_FAKE, CDC_REAL, "11111111111111111111111111111111", WRAPPED_SOL]) {
      expect(isAddress(a)).toBe(true);
    }
  });
  it("rejects everything else", () => {
    for (const s of ["", "hello", GATE_REAL + "x", GATE_REAL.slice(0, 31), "0" + GATE_REAL.slice(1), "z".repeat(44), 42, null]) {
      expect(isAddress(s)).toBe(false);
    }
  });
});

describe("shapeHistory: Gate.io USDT case", () => {
  const h = shapeHistory(GATE_VICTIM, gate as RawTransfer[], prices, window);
  const real = h.counterparties.find((c) => c.address === GATE_REAL)!;
  const fake = h.counterparties.find((c) => c.address === GATE_FAKE)!;

  it("the real deposit address first appears as a payment", () => {
    expect(real.first.direction).toBe("out");
    expect(real.first.at).toBe("2025-11-17T10:30:30Z");
    expect(real.out.count).toBe(1);
    expect(real.out.usd).toBeCloseTo(9.98, 2);
  });

  it("the lookalike first appears 12 s later as inbound dust", () => {
    expect(fake.first.direction).toBe("in");
    expect(fake.first.at).toBe("2025-11-17T10:30:42Z");
    expect(fake.first.dust).toBe(true);
    expect(fake.out.count).toBe(2); // the 10 USDT test, then 30,749.80 USDT
    expect(fake.out.usd).toBeGreaterThan(30_000);
  });
});

describe("shapeHistory: Crypto.com SOL case with forged payments", () => {
  const h = shapeHistory(CDC_VICTIM, cdc as RawTransfer[], prices, window);
  const real = h.counterparties.find((c) => c.address === CDC_REAL)!;
  const fake = h.counterparties.find((c) => c.address === CDC_FAKE)!;

  it("the real address was paid 10 SOL", () => {
    expect(real.first.direction).toBe("out");
    expect(real.out.usd).toBeCloseTo(710, 0);
    expect(real.out.unknownToken).toBe(0);
  });

  it("the lookalike arrived as dust, then as two payments in an unknown token", () => {
    expect(fake.first.direction).toBe("in");
    expect(fake.first.dust).toBe(true);
    expect(fake.out.unknownToken).toBe(2);
    expect(fake.out.unknownTxs).toHaveLength(2);
    expect(fake.out.count).toBe(3); // two forged entries, then the 1,176.73 SOL loss
  });

  it("asks prices for wrapped SOL, not the native placeholder", () => {
    const tokens = tokensToPrice(cdc as RawTransfer[]);
    expect(tokens).toContain(WRAPPED_SOL);
    expect(tokens).not.toContain("11111111111111111111111111111111");
  });
});
