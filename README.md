# Midsight

Midsight checks every Solana address you copy, before you paste it into a wallet. It stops poisoned lookalikes, forged payment history, clipboard hijacks and addresses that are not wallets at all.

It is a menu bar app for macOS and a tray app for Windows, built for the Long Tail hackathon (Consumer Apps track) in December 2026.

[midsight.app](https://midsight.app) · [Try the hackathon build](#try-it-hackathon-trial-build) · [Build it yourself](#build-it-yourself-recommended-for-real-use) · [How CoinGecko's API is used](#how-the-coingecko-api-is-used) · [How Solana is used](#how-solana-is-used)

![A lookalike stopped: it first reached the wallet as dust, and a "payment" to it was forged in a token someone else controls](web/src/img/alert-poisoned.webp)

| | |
|---|---|
| ![The Crypto.com case: same first 4 and last 5 characters, different middle](web/src/img/alert-lookalike.webp) | ![The clipboard was changed after the copy](web/src/img/alert-hijack.webp) |
| ![A token's address, with CoinGecko's data](web/src/img/token-check.webp) | ![Address book](web/src/img/address-book.webp) |

## Why

Address poisoning works like this. Right after you pay someone, a bot sends you dust from an address with the same first and last characters. Later you copy an address from your history to pay them again, and the copy is the attacker's. Two real cases on Solana mainnet:

- **Gate.io deposit, 2025-11-17.** Three lookalikes dusted the victim within two minutes of a 10 USDT payment. The test payment went to a lookalike, and then so did 30,749.80 USDT.
- **Crypto.com deposit, 2025-12-03.** The attacker forged a "payment" to the lookalike in the victim's own history, with a Token-2022 token whose permanent delegate moved it without the victim's signature. Less than an hour later, the victim sent 1,176.73 SOL to the lookalike.

Midsight catches both before the paste.

## Try it: hackathon trial build

The quickest way to try Midsight. These builds get their data from our hosted Worker, `api.midsight.app`, and exist for the hackathon; for real use, build your own (below).

- **macOS** 12 or later, Apple silicon and Intel: [midsight-0.2.2.dmg](https://midsight.app/download/midsight-0.2.2.dmg). Signed with a Developer ID and notarized.
- **Windows** x64, tested on Windows 11: [midsight-setup-0.2.2-amd64.exe](https://midsight.app/download/midsight-setup-0.2.2-amd64.exe). It is not code-signed, so SmartScreen asks first: choose *More info*, then *Run anyway*.

SHA-256 sums are at [midsight.app/download/SHA256SUMS](https://midsight.app/download/SHA256SUMS).

On first run Midsight asks for your wallet address (only the address) and reads its last 90 days of transfers. Then copy any Solana address anywhere. A quiet notification says what it is, and when it is not what it looks like, a warning window opens above everything else.

To see it catch the Crypto.com case:

1. In the address book, add `HJ7fn4kcgekayxSSD5gEMp6d8tzgDQ4WoBvJsfsBrYEz` as "Crypto.com deposit".
2. Copy `HJ7f9habMFyy1H8ZMMoQzHQ4vC48Z3ZPkTpawsfBrYEz`, the lookalike that took 1,176.73 SOL. Midsight stops it.
3. Copy `EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm` to see a token card, or `TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA` to see "A program, not a wallet".

## Build it yourself (recommended for real use)

All of Midsight is in this repository: the app, the Worker it gets data from, and the site. Building your own means the app you run is the code you can read, and the addresses you check go to a Worker you deploy, or straight to CoinGecko.

You need Go 1.27.4 or later, [Bun](https://bun.sh), on macOS the Xcode command line tools, and a CoinGecko Pro API key (Analyst plan or higher: wallet transfers are a paid on-chain endpoint). For the Worker, a free Cloudflare account.

### 1. Deploy your own Worker

```sh
cd worker
bun install
bunx wrangler login
bunx wrangler secret put COINGECKO_API_KEY --env self   # paste the key; Cloudflare stores it, no file holds it
bunx wrangler deploy --env self                          # prints https://midsight.<your-subdomain>.workers.dev
curl https://midsight.<your-subdomain>.workers.dev/v1/health
```

`--env self` deploys a Worker named `midsight` on your workers.dev subdomain, with the same rate limits as midsight.app's (`worker/wrangler.jsonc`).

### 2. Build the app for your Worker

```sh
cd app
bun install
export MYGO_LDFLAGS="-X github.com/WatchPugDao/midsight/app/internal/api.DefaultBase=https://midsight.<your-subdomain>.workers.dev"
bunx mygo build -platform darwin/arm64 -sign - -skip-notarize -skip-dmg   # build.noindex/darwin-arm64/Midsight.app
bunx mygo build -platform windows/amd64 -skip-installer                   # build.noindex/windows-amd64/Midsight.exe
```

Both run on a Mac; the Windows one is cross-compiled. `-sign -` signs the app ad hoc, without a Developer ID, which is enough to run it on the Mac that built it. Move it to Applications and open it. Settings › About shows the Worker it talks to.

### Or skip the Worker

In Settings, turn on **Use my own CoinGecko API key**. The app then calls CoinGecko and Solana RPC itself, with the same logic in Go (`app/internal/direct`), and nothing goes to any Worker. The key is kept in the Keychain or Credential Manager.

## What it checks

The rules run in the app, in Go (`app/internal/rules`), in this order:

| Rule | When | Says |
|---|---|---|
| R9 | The clipboard changed to a lookalike of what you just copied | ⛔ Your clipboard was changed |
| R1 | One of your wallets | ✅ |
| R4 | The address first reached your wallet as dust | ⛔ It poisoned your history |
| R5 | Every "payment" to it was in a token whose permanent delegate is someone else | ⛔ Fake payments in your history |
| R2 | In your address book, or you paid it in a priced token | ✅ |
| R3 | Same first and last characters as an address you know, different middle | ⛔ Not the address you know (works offline) |
| R6 | A token mint | Token card from CoinGecko and the chain |
| R7 | A pool, token account, program or program-derived address | ⚠️ Not a wallet |
| R8 | Anything else; ⛔ if it has sent dust to 10 or more wallets | ⚠️ First time you see it |

Every address also gets a fingerprint of four emoji, keyed by a secret that never leaves your computer. An attacker can match an address's ends, but not its fingerprint.

## Privacy

- Midsight looks at what you copy only to find a Solana address (`app/internal/guard`). Anything longer than 100 characters, or not exactly one address, is dropped at once: not stored, logged or sent. What password managers mark as private is not read at all. Paused, Midsight reads nothing you copy.
- It never changes what you copy, never sees a key, and cannot move funds.
- What leaves your computer: a copied address, to be checked, and your own wallet addresses, to read their history. They go to the Worker over https, or with your own key straight to CoinGecko and Solana RPC.
- The Worker keeps no invocation logs or traces, and its own logs carry no addresses (`worker/wrangler.jsonc`).
- Saved addresses, names and checks stay in a file on your computer. Fingerprints are made with a key that never leaves your computer.

## How the CoinGecko API is used

All the data comes from CoinGecko's on-chain API, through the Worker (`worker/`: yours, or midsight.app's at `api.midsight.app`). The Worker holds the key; midsight.app's caches answers for 60 seconds.

- `GET /onchain/networks/solana/wallets/{wallet}/transfers`: your wallet's last 90 days of transfers, which tell the addresses you really paid apart from the ones that sent you dust first. A copied address's last 30 days show whether it is new and whether it sends dust to many wallets.
- `GET /onchain/simple/networks/solana/token_price/{tokens}`: USD values, which tell dust and payments in worthless tokens apart from real ones.
- `GET /onchain/networks/solana/tokens/{mint}` and `/tokens/{mint}/info`: the token card (price, liquidity, top pools, holders, GeckoTerminal score, honeypot flag, authorities).
- `GET /onchain/networks/solana/pools/{address}`: whether a copied address is a liquidity pool.

Data provided by [CoinGecko](https://www.coingecko.com/en/api?utm_source=midsight&utm_medium=referral).

## How Solana is used

- Addresses are Solana public keys. Midsight checks them as base58, and uses Ed25519 point decompression to spot program-derived addresses, which no one holds a key for.
- `getAccountInfo` on a copied address tells a wallet from an empty account, a token mint, a token account, a program or program data.
- `getMultipleAccounts` reads the tokens used in "payments" that have no price. A Token-2022 permanent delegate other than you means the payment was forged, not signed by you.
- RPC goes to PublicNode's free endpoint.

## Development

```sh
cd worker
cp .dev.vars.example .dev.vars   # put your CoinGecko key in .dev.vars, which git ignores
bun install
bun run dev                      # http://127.0.0.1:8797
```

```sh
cd app
bun install
MIDSIGHT_API=http://127.0.0.1:8797 bun run dev   # Midsight Dev, against the local Worker
```

Without `MIDSIGHT_API`, `bun run dev` uses the Worker the build names (`api.midsight.app` by default). It only accepts https, or http on this computer.

Tests: `make check` (go vet, go test, tsc) and `cd worker && bun run test`.

midsight.app's release builds, from the repo root: `make mac` (universal, signed and notarized; needs a Developer ID and a notarytool profile) and `make windows` (NSIS installer; `brew install makensis`). The site is in `web/` (see `web/README.md`); `.env.example` is for its data script.

## Layout

- `app/`: the desktop app, built with [Mygo](https://github.com/egoist/mygo). Go for the clipboard, rules and data; Preact for the windows.
- `worker/`: the Cloudflare Worker that serves CoinGecko and Solana data. It gives data, not verdicts.
- `web/`: midsight.app.

## License

MIT, see [LICENSE](LICENSE). The fonts are under the SIL Open Font License (`app/src/fonts/OFL.txt`).
