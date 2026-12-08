import raw from "../wrangler.jsonc?raw";
import { describe, expect, it } from "vitest";

// wrangler.jsonc's comments are whole lines, so dropping them leaves JSON.
const config = JSON.parse(
  raw
    .split("\n")
    .filter((l: string) => !l.trim().startsWith("//"))
    .join("\n"),
);

describe("wrangler.jsonc", () => {
  it("gives a self-hosted Worker the same settings as midsight.app's", () => {
    const self = config.env.self;
    expect(self.vars).toEqual(config.vars);
    expect(self.ratelimits).toEqual(config.ratelimits);
  });

  it("keeps a self-hosted Worker off api.midsight.app", () => {
    expect(config.env.self.routes).toEqual([]);
    expect(config.env.self.workers_dev).toBe(true);
    expect(config.workers_dev).toBe(false);
  });
});
