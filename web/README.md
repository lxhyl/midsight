# midsight.app

The product site for Midsight. Plain HTML, CSS and JS with no framework, served by Cloudflare Pages (project `midsight`).

```
npm install            # puppeteer-core, only for rendering og.png and apple-touch-icon.png at build time
npm run data           # refresh src/data/cases.js from CoinGecko and Solana RPC (needs COIN_API in ../.env)
node scripts/shots.mjs # remake src/img/*.webp from the app screenshots in ../shots/2026-12-08-film/site/
npm run build          # src/ -> dist/, plus the two rendered images; checks the installers in src/download/
npm run serve          # preview dist/ on http://127.0.0.1:8787
npm run deploy         # build, then wrangler pages deploy
```

- Every figure on the page is either Bitquery's (linked on the page) or computed from `src/data/cases.js`, which `scripts/fetch-data.mjs` builds from real CoinGecko and Solana RPC responses. The CoinGecko key is only read from `../.env` by that script; it never reaches `src/` or `dist/`.
- The page makes no API calls of its own: everything it shows is in `src/data/cases.js` and `src/img/`. `connect-src` in `src/_headers` allows only Cloudflare's analytics beacon.
- `src/img/*.webp` are the app screenshots the page shows: Retina captures of the Mac app with a demo wallet, converted to sRGB and WebP by `scripts/shots.mjs`. These are committed (`web/.gitignore` lets them through). Every other image, including the source captures, `og.png` and `apple-touch-icon.png`, stays out of git.
- The installers are served from `/download/` but never committed. `src/index.html` links them by name (the Get Midsight buttons and the two download cards), and the files sit in `src/download/` (git-ignored), so `src/` and `dist/` both serve working downloads. For a new release, put the `midsight-<version>.dmg`, `midsight-setup-<version>-amd64.exe` and a `SHA256SUMS` listing both into `src/download/`, remove the old ones, and change the four links in `src/index.html`. The build stops if the page links anything else, a file is missing, the versions differ, or a SHA-256 doesn't match.
- Fonts: Schibsted Grotesk and Martian Mono, both SIL Open Font License, self-hosted.
