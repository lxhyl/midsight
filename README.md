# Midsight

Midsight checks every Solana address you copy, before you paste it into a wallet. It stops poisoned lookalikes, forged payment history, clipboard hijacks and addresses that are not wallets at all.

A menu bar app for macOS and a tray app for Windows. Built for the Long Tail hackathon (Consumer Apps track), from 1 December 2026.

![A poisoned lookalike, blocked](web/src/img/alert-lookalike.webp)

| | |
|---|---|
| ![The clipboard was changed after the copy](web/src/img/alert-hijack.webp) | ![Token quick-check](web/src/img/token-check.webp) |
| ![Address book](web/src/img/address-book.webp) | |

## Get it

- **macOS** (12 or later, Apple silicon and Intel): the `.dmg` from [midsight.app](https://midsight.app/#get). Signed with a Developer ID and notarized.
- **Windows** (x64, tested on Windows 11): the installer from [midsight.app](https://midsight.app/#get). It is not code-signed, so SmartScreen asks first: choose *More info*, then *Run anyway*.

On first run Midsight asks for your wallet address (only the address) and reads its last 90 days of transfers. Then copy any Solana address anywhere: a quiet notification says what it is, and a warning window opens above everything when it is not what it looks like.

## What it checks

The rules run in the app, in Go (`app/internal/rules`). In order:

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

## How the CoinGecko API is used

The data comes from CoinGecko's on-chain API, through our Worker (`worker/`, at `api.midsight.app`), which holds the key and caches answers for 60 seconds:

- `GET /onchain/networks/solana/wallets/{wallet}/transfers`: your wallet's last 90 days of transfers, turned into the addresses you really paid and the ones that sent you dust first. A copied address's last 30 days show whether it is new and whether it sends dust to many wallets.
- `GET /onchain/simple/networks/solana/token_price/{tokens}`: USD values, to tell dust and payments in worthless tokens from real ones.
- `GET /onchain/networks/solana/tokens/{mint}` and `/tokens/{mint}/info`: the token card (price, liquidity, top pools, holders, GeckoTerminal score, honeypot flag, authorities).
- `GET /onchain/networks/solana/pools/{address}`: whether a copied address is a liquidity pool.

In Settings you can use your own CoinGecko Pro key instead (Analyst plan or higher, for wallet transfers). The app then calls CoinGecko directly, with the same code in Go (`app/internal/direct`), and nothing goes to the Worker. Data by CoinGecko.

## How Solana is used

- Addresses are Solana public keys: base58 checks, and Ed25519 decompression to tell program-derived addresses, which no one holds a key for.
- `getAccountInfo` on a copied address: wallet, empty, token mint, token account, program or program data.
- `getMultipleAccounts` on tokens used in "payments" that have no price: a Token-2022 permanent delegate other than you means the payment was forged, not signed by you.
- RPC is PublicNode's free endpoint.

## Build from source

Needs Go 1.27.3 or later, [Bun](https://bun.sh), and on macOS the Xcode command line tools.

```sh
cd app
bun install
bun run dev                      # Midsight Dev, against api.midsight.app
make -C .. check                 # go vet, go test, tsc
```

To run the Worker locally, with your own CoinGecko Pro key:

```sh
cd worker
cp .dev.vars.example .dev.vars   # put the key in .dev.vars; never commit it
npm install
npm run dev                      # http://127.0.0.1:8797
# then start the app with MIDSIGHT_API=http://127.0.0.1:8797
```

Release builds: `make mac` (universal, signed and notarized) and `make windows` (NSIS installer), from the repo root. The site is in `web/` (see `web/README.md`).

## Layout

- `app/`: the Mygo app. Go for the clipboard, rules and data; Preact for the windows.
- `worker/`: the Cloudflare Worker that serves CoinGecko and Solana data. It gives data, not verdicts.
- `web/`: midsight.app.
- `docs/design.md`: the design and the decisions behind it, in Chinese. `research/`: notes on address poisoning on Solana.
