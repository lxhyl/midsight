// Copies src/ to dist/ and renders the two images the page links to (og.png, apple-touch-icon.png).
// The images are build output, so they stay out of git. Run from web/: npm run build
import { cpSync, rmSync, existsSync, readFileSync, writeFileSync, readdirSync, mkdirSync, copyFileSync } from 'node:fs';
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
// The installers are served from midsight.app/download/ but never committed. Put the release's .dmg and
// .exe in web/release/ (ignored by git) with a SHA256SUMS file listing both. The build checks each file
// against SHA256SUMS, copies it to dist/download/, and writes its version, size and SHA-256 into the page.
{
  const rel = root + 'release/';
  if (!existsSync(rel + 'SHA256SUMS')) throw new Error('web/release/ needs the .dmg, the .exe and SHA256SUMS (see README)');
  const files = readdirSync(rel);
  const pick = re => { const m = files.filter(f => re.test(f)); if (m.length !== 1) throw new Error(`web/release/ needs exactly one file like ${re}, found ${m.length}`); return m[0]; };
  const mac = pick(/^midsight-\d+\.\d+\.\d+\.dmg$/), win = pick(/^midsight-setup-\d+\.\d+\.\d+-amd64\.exe$/);
  const version = mac.match(/\d+\.\d+\.\d+/)[0];
  if (!win.includes(`-${version}-`)) throw new Error(`web/release/: ${mac} and ${win} are different versions`);
  const sums = Object.fromEntries(readFileSync(rel + 'SHA256SUMS', 'utf8').split('\n')
    .map(l => l.trim().match(/^([0-9a-fA-F]{64})\s+\*?(\S+)$/)).filter(Boolean).map(m => [m[2], m[1].toLowerCase()]));
  mkdirSync(dist + 'download');
  const ship = f => {
    const buf = readFileSync(rel + f), sha = createHash('sha256').update(buf).digest('hex');
    if (sums[f] !== sha) throw new Error(`${f}: SHA-256 is ${sha}, SHA256SUMS says ${sums[f] ?? 'nothing'}`);
    copyFileSync(rel + f, dist + 'download/' + f);
    return { url: '/download/' + f, size: (buf.length / 1e6).toFixed(1) + ' MB', sha };
  };
  const M = ship(mac), W = ship(win);
  rewrite('index.html', [['__VERSION__', version], ['__MAC_URL__', M.url], ['__MAC_SIZE__', M.size], ['__MAC_SHA256__', M.sha],
    ['__WIN_URL__', W.url], ['__WIN_SIZE__', W.size], ['__WIN_SHA256__', W.sha]]);
  console.log('download', version, mac, M.size, win, W.size);
}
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
