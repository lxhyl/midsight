# midsight.app

The product site for Midsight. Plain HTML, CSS and JS with no framework, served by Cloudflare Pages (project `midsight`).

```
npm install            # puppeteer-core, only for rendering og.png and apple-touch-icon.png at build time
npm run data           # refresh src/data/cases.js from CoinGecko and Solana RPC (needs COIN_API in ../.env)
node scripts/shots.mjs # remake src/img/*.webp from the app screenshots in ../shots/2026-12-03-ui/site/
npm run build          # src/ -> dist/, plus the two rendered images
npm run serve          # preview dist/ on http://127.0.0.1:8787
npm run deploy         # build, then wrangler pages deploy
```

- Every figure on the page is either Bitquery's (linked on the page) or computed from `src/data/cases.js`, which `scripts/fetch-data.mjs` builds from real CoinGecko and Solana RPC responses. The CoinGecko key is only read from `../.env` by that script; it never reaches `src/` or `dist/`.
- `API_BASE` at the top of `src/app.js` is `https://api.midsight.app`. The footer status reads `GET /v1/health`. The API allows CORS only from midsight.app and www, so on `*.pages.dev` previews the status shows "not responding". If the API host changes, update `connect-src` in `src/_headers` too.
- `src/img/*.webp` are the app screenshots the page shows: Retina captures of the Mac app with a demo wallet, converted to sRGB and WebP by `scripts/shots.mjs`. These are committed (`web/.gitignore` lets them through). Every other image, including the source captures, `og.png` and `apple-touch-icon.png`, stays out of git.
- Fonts: Schibsted Grotesk and Martian Mono, both SIL Open Font License, self-hosted.
