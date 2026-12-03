# midsight.app

The product site for Midsight. Plain HTML, CSS and JS with no framework, served by Cloudflare Pages (project `midsight`).

```
npm install            # puppeteer-core, only for rendering og.png and apple-touch-icon.png at build time
npm run data           # refresh src/data/cases.js from CoinGecko and Solana RPC (needs COIN_API in ../.env)
node scripts/shots.mjs # remake src/img/*.webp from the app screenshots in ../shots/2026-12-03-ui/site/
npm run build          # src/ -> dist/, plus the two rendered images and the installers from release/
npm run serve          # preview dist/ on http://127.0.0.1:8787
npm run deploy         # build, then wrangler pages deploy
```

- Every figure on the page is either Bitquery's (linked on the page) or computed from `src/data/cases.js`, which `scripts/fetch-data.mjs` builds from real CoinGecko and Solana RPC responses. The CoinGecko key is only read from `../.env` by that script; it never reaches `src/` or `dist/`.
- The page makes no API calls of its own: everything it shows is in `src/data/cases.js` and `src/img/`. `connect-src` in `src/_headers` allows only Cloudflare's analytics beacon.
- `src/img/*.webp` are the app screenshots the page shows: Retina captures of the Mac app with a demo wallet, converted to sRGB and WebP by `scripts/shots.mjs`. These are committed (`web/.gitignore` lets them through). Every other image, including the source captures, `og.png` and `apple-touch-icon.png`, stays out of git.
- The installers are served from `/download/` but never committed. Before building, put the release's `midsight-<version>.dmg`, `midsight-setup-<version>-amd64.exe` and a `SHA256SUMS` listing both into `web/release/` (git-ignored). The build stops if a file is missing or its SHA-256 doesn't match, then copies them to `dist/download/` and writes the version, size and SHA-256 into the Get section.
- Fonts: Schibsted Grotesk and Martian Mono, both SIL Open Font License, self-hosted.
