// Copies src/ to dist/ and renders the two images the page links to (og.png, apple-touch-icon.png).
// The images are build output, so they stay out of git. Run from web/: npm run build
import { cpSync, rmSync, existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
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
// The installers sit in src/download/, at the URLs index.html links to, but never in git: put the release's
// .dmg, .exe and a SHA256SUMS listing both there before building (see README). The build checks that the page
// links exactly one .dmg and one .exe of the same version, that each is there with the SHA-256 SHA256SUMS
// gives, and ships nothing else from download/ but SHA256SUMS.
{
  const dl = src + 'download/';
  if (!existsSync(dl + 'SHA256SUMS')) throw new Error('web/src/download/ needs the .dmg, the .exe and SHA256SUMS (see README)');
  const sums = Object.fromEntries(readFileSync(dl + 'SHA256SUMS', 'utf8').split('\n')
    .map(l => l.trim().match(/^([0-9a-fA-F]{64})\s+\*?(\S+)$/)).filter(Boolean).map(m => [m[2], m[1].toLowerCase()]));
  const linked = [...new Set([...readFileSync(dist + 'index.html', 'utf8').matchAll(/href="\/download\/([^"]+)"/g)].map(m => m[1]))].filter(f => f !== 'SHA256SUMS');
  const mac = linked.filter(f => /^midsight-\d+\.\d+\.\d+\.dmg$/.test(f)), win = linked.filter(f => /^midsight-setup-\d+\.\d+\.\d+-amd64\.exe$/.test(f));
  if (mac.length !== 1 || win.length !== 1 || linked.length !== 2) throw new Error(`index.html must link one .dmg and one .exe in /download/, found: ${linked.join(' ') || 'none'}`);
  const version = mac[0].match(/\d+\.\d+\.\d+/)[0];
  if (!win[0].includes(`-${version}-`)) throw new Error(`index.html links ${mac[0]} and ${win[0]}: different versions`);
  for (const f of linked) {
    if (!existsSync(dl + f)) throw new Error(`index.html links /download/${f}, which is not in web/src/download/`);
    const buf = readFileSync(dl + f), sha = createHash('sha256').update(buf).digest('hex');
    if (sums[f] !== sha) throw new Error(`${f}: SHA-256 is ${sha}, SHA256SUMS says ${sums[f] ?? 'nothing'}`);
    console.log('download', f, (buf.length / 1e6).toFixed(1) + ' MB');
  }
  for (const f of readdirSync(dist + 'download')) if (!linked.includes(f) && f !== 'SHA256SUMS') rmSync(dist + 'download/' + f);
}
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
  // Discord and X cache link previews by image URL, so a new og.png gets a new URL.
  rewrite('index.html', [['/og.png"', `/og.png?v=${v('og.png')}"`]]);

  await page.setViewport({ width: 180, height: 180, deviceScaleFactor: 1 });
  const svg = readFileSync(src + 'icon.svg', 'utf8').replace('<svg ', '<svg width="180" height="180" style="display:block" ');
  await page.setContent(`<html><body style="margin:0;background:#fff">${svg}</body></html>`);
  await page.screenshot({ path: dist + 'apple-touch-icon.png' });
} finally {
  await browser.close();
}
console.log('built', dist);
