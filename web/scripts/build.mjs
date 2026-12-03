// Copies src/ to dist/ and renders the two images the page links to (og.png, apple-touch-icon.png).
// The images are build output, so they stay out of git. Run from web/: npm run build
import { cpSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const src = root + 'src/', dist = root + 'dist/';
rmSync(dist, { recursive: true, force: true });
cpSync(src, dist, { recursive: true, filter: p => !p.endsWith('og.html') });

// Version the CSS, JS and data URLs by content, so a new deploy is never hidden behind a browser cache.
const v = f => createHash('sha256').update(readFileSync(dist + f)).digest('hex').slice(0, 10);
const rewrite = (file, pairs) => {
  let text = readFileSync(dist + file, 'utf8');
  for (const [from, to] of pairs) { if (!text.includes(from)) throw new Error(`${file}: ${from} not found`); text = text.replaceAll(from, to); }
  writeFileSync(dist + file, text);
};
rewrite('app.js', [["'./data/cases.js'", `'./data/cases.js?v=${v('data/cases.js')}'`]]);
const assets = [['/styles.css"', `/styles.css?v=${v('styles.css')}"`], ['/app.js"', `/app.js?v=${v('app.js')}"`]];
// Download links, sizes and hashes are filled in when a release is published; never ship the placeholders.
{ const left = readFileSync(dist + 'index.html', 'utf8').match(/__[A-Z0-9_]+__/g); if (left) throw new Error('index.html still has release placeholders: ' + [...new Set(left)].join(' ')); }
rewrite('index.html', assets);
rewrite('404.html', [assets[0]]);

const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!existsSync(chrome)) { console.warn('Chrome not found, skipping og.png and apple-touch-icon.png. Set CHROME_PATH.'); process.exit(0); }
const { default: puppeteer } = await import('puppeteer-core');
const browser = await puppeteer.launch({ executablePath: chrome, headless: 'new' });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 630, deviceScaleFactor: 1 });
  await page.goto('file://' + src + 'og.html', { waitUntil: 'networkidle0' });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: dist + 'og.png' });

  await page.setViewport({ width: 180, height: 180, deviceScaleFactor: 1 });
  const svg = readFileSync(src + 'icon.svg', 'utf8').replace('<svg ', '<svg width="180" height="180" style="display:block" ');
  await page.setContent(`<html><body style="margin:0;background:#fff">${svg}</body></html>`);
  await page.screenshot({ path: dist + 'apple-touch-icon.png' });
} finally {
  await browser.close();
}
console.log('built', dist);
