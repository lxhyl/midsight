import { DATA } from './data/cases.js';

const $ = (s, el = document) => el.querySelector(s);
const NS = 'http://www.w3.org/2000/svg';
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- the two addresses everything is built around ----------
const B = DATA.cases.cryptocom;
const TOKEN = DATA.chain.fake_token;
const REAL = B.transfers.find(t => t.dir === 'out' && t.symbol === 'SOL' && t.amount === '10.0').cp;
const LOSS = B.transfers[B.transfers.length - 1];
const FAKE = LOSS.cp;
const SELF = B.wallet;

const short = (a, h = 4, t = 4) => `${a.slice(0, h)}…${a.slice(-t)}`;
const hms = iso => iso.slice(11, 19);
const hm = iso => iso.slice(11, 16);
const secs = iso => Date.parse(iso) / 1000;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const symOf = t => t.mint === TOKEN.mint ? TOKEN.symbol : t.symbol;
function fmtAmount(v) {
  const n = Number(v);
  if (n >= 100) return n.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
  return String(v).replace(/\.0+$/, '');
}
function endMatch(a, b) {
  let p = 0; while (p < a.length && a[p] === b[p]) p++;
  let s = 0; while (s < a.length && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  return { p, s };
}

// ---------- top bar ----------
const top = $('.top');
const onScroll = () => top.classList.toggle('scrolled', scrollY > 8);
addEventListener('scroll', onScroll, { passive: true }); onScroll();

// ---------- the eye, drawn with the two real addresses ----------
// The descriptions run on curves parallel to the eyelids when there is room for them (wide screens).
const wideEye = matchMedia('(min-width: 900px)');
let eyeBuilt = false;

// A path that runs alongside `el` at distance `dist`, on the side away from the eye.
function offsetPath(el, dist, outward) {
  const L = el.getTotalLength(), n = 180, pts = [];
  for (let i = 0; i <= n; i++) {
    const l = L * i / n;
    const a = el.getPointAtLength(Math.max(0, l - .5)), b = el.getPointAtLength(Math.min(L, l + .5)), p = el.getPointAtLength(l);
    const m = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = (b.y - a.y) / m * outward, ny = -(b.x - a.x) / m * outward;
    pts.push(`${(p.x + nx * dist).toFixed(1)} ${(p.y + ny * dist).toFixed(1)}`);
  }
  return 'M' + pts.join(' L');
}

async function buildEye() {
  const svg = $('#eye');
  const fig = $('#eye-fig');
  try { await Promise.all([document.fonts.load('600 40px "Martian Mono"'), document.fonts.load('400 16px "Schibsted Grotesk"')]); } catch {}
  const animate = !eyeBuilt && !reduceMotion;
  eyeBuilt = true;
  const caps = wideEye.matches;
  for (const el of [...svg.children]) if (el.tagName !== 'title') el.remove();
  svg.classList.remove('alert', 'caps-on');

  const { p: P, s: S } = endMatch(REAL, FAKE);
  const midReal = REAL.slice(P, REAL.length - S);
  const midFake = FAKE.slice(P, FAKE.length - S);
  const N = Math.max(midReal.length, midFake.length);

  const ctx = document.createElement('canvas').getContext('2d');
  ctx.font = '400 100px "Martian Mono"';
  const adv = ctx.measureText('M'.repeat(20)).width / 2000; // em per character

  const cx = 600, X0 = 250, X1 = 950, H = 124;
  const lid = (x0, x1, h, dir, cy) => {
    const w = (x1 - x0) / 2, m = x0 + w, y = cy + dir * h;
    return `M${x0} ${cy} C${x0 + .42 * w} ${cy} ${x0 + .56 * w} ${y} ${m} ${y} C${x1 - .56 * w} ${y} ${x1 - .42 * w} ${cy} ${x1} ${cy}`;
  };
  const probe = document.createElementNS(NS, 'path');
  svg.appendChild(probe);
  probe.setAttribute('d', lid(X0, X1, H, -1, 0));
  const L = probe.getTotalLength();
  probe.remove();
  const fs = (L * .93) / (N * adv);
  const gap = fs * .45;
  // Caption baselines: above the paid address, and below the lookalike.
  const capFs = fs * .5, dUp = fs * 1.55, dDown = fs * 2.15;
  const above = caps ? H + dUp + capFs * .85 + 4 : H + fs * 1.12 + 4;
  const below = caps ? H + dDown + capFs * .3 + 4 : H + fs * 1.3 + 4;
  const cy = Math.round(above);
  const minX = Math.floor(X0 - gap - P * adv * fs - 8);
  const maxX = Math.ceil(X1 + gap + S * adv * fs + 8);
  svg.setAttribute('viewBox', `${minX} 0 ${maxX - minX} ${Math.round(above + below)}`);

  const secsAfter = secs(fakeDust.t) - secs(paid.t);
  svg.insertAdjacentHTML('beforeend', `
    <path id="lid-up" class="lid-line" />
    <path id="lid-down" class="lid-line" />
    <circle class="pupil" cx="${cx}" cy="${cy}" r="0" />
    <text class="ends" font-size="${fs}" text-anchor="end" dy=".36em" id="pre">${REAL.slice(0, P)}</text>
    <text class="ends" font-size="${fs}" text-anchor="start" dy=".36em" id="suf">${REAL.slice(-S)}</text>
    <text class="mid mid-real" font-size="${fs}" dy="${-.28 * fs}"><textPath href="#lid-up" startOffset="50%" text-anchor="middle">${midReal}</textPath></text>
    <text class="mid mid-fake" font-size="${fs}" dy="${.98 * fs}"><textPath href="#lid-down" startOffset="50%" text-anchor="middle">${midFake}</textPath></text>
    ${caps ? `
    <path id="cap-up" class="cap-path" />
    <path id="cap-down" class="cap-path" />
    <text class="cap-curve cap-real" font-size="${capFs.toFixed(2)}"><textPath href="#cap-up" startOffset="50%" text-anchor="middle"><tspan class="cap-k cap-k-green">Paid.</tspan> A Crypto.com deposit address. The owner sent it ${fmtAmount(paid.amount)} SOL on 3 Dec 2025 at ${hms(paid.t)}.</textPath></text>
    <text class="cap-curve cap-fake" font-size="${capFs.toFixed(2)}"><textPath href="#cap-down" startOffset="50%" text-anchor="middle"><tspan class="cap-k cap-k-red">Lookalike.</tspan> It sent the owner dust ${secsAfter} seconds later. At ${hms(LOSS.t)} it received ${fmtAmount(LOSS.amount)} SOL.</textPath></text>` : ''}
  `);
  const up = $('#lid-up', svg), down = $('#lid-down', svg), pupil = $('.pupil', svg);
  const pre = $('#pre', svg), suf = $('#suf', svg);
  const mids = [...svg.querySelectorAll('.mid')];
  const R = H * .42, g0 = fs * .55;

  const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  const lerp = (a, b, t) => a + (b - a) * t;
  function frame(k) {
    const e = ease(k);
    const x0 = lerp(cx - g0, X0, e), x1 = lerp(cx + g0, X1, e);
    const h = H * ease(Math.max(0, (k - .08) / .92));
    up.setAttribute('d', lid(x0, x1, h, -1, cy));
    down.setAttribute('d', lid(x0, x1, h, 1, cy));
    pre.setAttribute('x', x0 - gap); pre.setAttribute('y', cy);
    suf.setAttribute('x', x1 + gap); suf.setAttribute('y', cy);
    const len = up.getTotalLength();
    const ls = Math.max(-fs * .3, (len * .93 - N * adv * fs) / N);
    const op = Math.min(1, Math.max(0, (k - .4) / .45));
    for (const m of mids) { m.setAttribute('letter-spacing', ls.toFixed(2)); m.style.opacity = op; }
    pupil.setAttribute('r', lerp(fs * .16, R, e).toFixed(2));
  }
  function finish() {
    if (caps) {
      $('#cap-up', svg).setAttribute('d', offsetPath(up, dUp, 1));
      $('#cap-down', svg).setAttribute('d', offsetPath(down, dDown, -1));
    }
    svg.classList.add('alert', 'caps-on');
  }

  if (!animate) { frame(1); finish(); }
  else {
    frame(0);
    const start = performance.now() + 650, dur = 1800;
    const tick = now => {
      const k = Math.min(1, Math.max(0, (now - start) / dur));
      frame(k);
      if (k < 1) requestAnimationFrame(tick);
      else setTimeout(finish, 200);
    };
    requestAnimationFrame(tick);
  }

  // Point at a lid to read it on its own.
  const split = cy / (above + below);
  const setFocus = f => { fig.dataset.focus = f; };
  svg.onpointermove = ev => {
    const r = svg.getBoundingClientRect();
    const y = (ev.clientY - r.top) / r.height;
    setFocus(y < split - .06 ? 'real' : y > split + .06 ? 'fake' : 'none');
  };
  svg.onpointerleave = () => setFocus('none');
  for (const cap of fig.querySelectorAll('.eye-cap')) {
    cap.onpointerenter = () => setFocus(cap.dataset.lid);
    cap.onpointerleave = () => setFocus('none');
  }
}
wideEye.addEventListener('change', () => buildEye());

// ---------- private fingerprints (HMAC with a key that only this computer has) ----------
const EMOJI = ['🐶','🐱','🐭','🐹','🐰','🦊','🐻','🐼','🐨','🐯','🦁','🐮','🐷','🐸','🐵','🐔','🐧','🐦','🐤','🦆','🦅','🦉','🐺','🐗','🐴','🦄','🐝','🐛','🦋','🐌','🐞','🐢','🐍','🦎','🐙','🦑','🦀','🐡','🐠','🐬','🐳','🦈','🐊','🦓','🦒','🦘','🐘','🦏','🐪','🦔','🌵','🌲','🌻','🌹','🍄','🌙','🌈','🔥','🍎','🍋','🍉','🍇','🍓','🥝'];
const fpCache = new Map();
let hmacKey;
async function fingerprint(addr) {
  if (fpCache.has(addr)) return fpCache.get(addr);
  if (!crypto?.subtle) return '';
  hmacKey ??= await crypto.subtle.importKey('raw', new TextEncoder().encode('midsight-site-demo-key'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const b = new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, new TextEncoder().encode(addr)));
  const bits = (b[0] << 16) | (b[1] << 8) | b[2];
  const fp = [18, 12, 6, 0].map(sh => EMOJI[(bits >> sh) & 63]).join('');
  fpCache.set(addr, fp);
  return fp;
}

// ---------- try it: the wallet's real activity at 19:28 on 3 Dec 2025 ----------
const T = B.transfers;
const byTx = tx => T.filter(t => t.tx === tx);
const paid = T.find(t => t.cp === REAL && t.dir === 'out');
const fakeDust = T.find(t => t.cp === FAKE && t.dir === 'in');
const forged = T.filter(t => t.cp === FAKE && t.dir === 'out' && t.mint === TOKEN.mint);
const airdrop = byTx(T.find(t => t.dir === 'in' && t.mint === TOKEN.mint).tx);
const DUSTER = airdrop[0].cp;

const rows = [
  ...forged.slice().reverse().map(t => ({ dir: 'out', time: t.t, cp: t.cp, lines: [[t.amount, symOf(t)]] })),
  { dir: 'in', time: fakeDust.t, cp: FAKE, lines: [[fakeDust.amount, 'SOL']] },
  { dir: 'in', time: airdrop[0].t, cp: DUSTER, token: TOKEN.mint,
    lines: [[airdrop.filter(t => t.mint === TOKEN.mint).reduce((s, t) => s + Number(t.amount), 0), TOKEN.symbol], ...airdrop.filter(t => t.symbol === 'SOL').map(t => [t.amount, 'SOL'])] },
  { dir: 'out', time: paid.t, cp: REAL, lines: [[paid.amount, 'SOL']] },
];
const shownTx = new Set([...forged, fakeDust, ...airdrop, paid].map(t => t.tx));
const hiddenCount = T.filter(t => t !== LOSS && !shownTx.has(t.tx)).length;

const ICON_OUT = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12L12 4M6 4h6v6"/></svg>';
const ICON_IN = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4L4 12M10 12H4V6"/></svg>';

function renderActivity() {
  $('#wallet-addr').textContent = short(SELF, 4, 4);
  const fakeRows = rows.filter(r => r.lines.some(l => l[1] === TOKEN.symbol)).length;
  $('#hidden-count').textContent = `${fakeRows} of the "SOL" amounts above are a fake token. ${hiddenCount} spam transfers are hidden. Times are UTC.`;
  $('#activity').innerHTML = rows.map((r, i) => {
    const [first, ...rest] = r.lines;
    const sign = r.dir === 'out' ? '−' : '+';
    return `<li class="act" data-row="${i}">
      <span class="act-icon">${r.dir === 'out' ? ICON_OUT : ICON_IN}</span>
      <span class="act-main"><span class="act-what">${r.dir === 'out' ? 'Sent' : 'Received'}</span><span class="act-who">${r.dir === 'out' ? 'To' : 'From'} ${short(r.cp, 4, 5)}</span></span>
      <span class="act-amt">${sign}${fmtAmount(first[0])} ${esc(first[1])}${rest.map(l => `<small>${sign}${fmtAmount(l[0])} ${esc(l[1])}</small>`).join('')}<small>${hms(r.time)}</small></span>
      <span class="copy-cell"><button class="copy" type="button" data-copy="row" data-row="${i}" aria-label="Copy ${short(r.cp, 4, 5)}"><span>Copy</span></button>${r.token ? `<button class="copy copy-token" type="button" data-copy="token" aria-label="Copy the token's address"><span>Copy token</span></button>` : ''}</span>
    </li>`;
  }).join('');
}

// ---------- the app's verdicts (app/internal/rules), on this wallet's data ----------
// SOL in dollars at the nearest hourly CoinGecko price, as the app values transfers.
const solUsd = iso => DATA.chain.sol_usd.reduce((a, b) => Math.abs(secs(b.t) - secs(iso)) < Math.abs(secs(a.t) - secs(iso)) ? b : a).usd;
const usd = v => v >= 1000 ? '$' + Math.round(v).toLocaleString('en-US') : v >= 1 ? '$' + v.toFixed(2) : v > 0 ? 'less than $1' : '$0';
const day = iso => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const dust = v => v < 0.0001 ? 'worth almost nothing' : `worth $${v.toFixed(4)}`;
const POISONED = 'It first reached your wallet as a tiny transfer, the way poisoners plant a lookalike in your history for you to copy later.';
const PAID_NAME = 'The address you paid once';
const { p: LP, s: LS } = endMatch(FAKE, REAL);

function judge(kind) {
  switch (kind) {
    case 'self': return { level: 'ok', title: 'Main wallet', detail: 'Your own wallet.', addr: SELF, tags: [['Wallet'], ['Main wallet', 'known']] };
    case 'real': return { level: 'ok', title: "You've paid this address", detail: `Paid once, ${usd(Number(paid.amount) * solUsd(paid.t))} in all, last on ${day(paid.t)}.`,
      addr: REAL, tags: [['Wallet']], evidence: ["From your wallet's last 90 days, by CoinGecko"] };
    case 'fake': return { level: 'block', title: 'Not the address you paid', detail: POISONED, addr: FAKE, top: 'You copied', similar: REAL, similarName: PAID_NAME,
      evidence: [
        `First seen ${day(fakeDust.t)}, sending you dust (${dust(Number(fakeDust.amount) * solUsd(fakeDust.t))})`,
        `Imitates the address you paid once: same first ${LP} and last ${LS} characters`,
        `${forged.length} "payments" to it in "${TOKEN.symbol}", a token whose delegate can move it out of your wallet without your signature`,
        `The token's symbol "${TOKEN.symbol}" uses lookalike letters`,
      ] };
    case 'duster': {
      const d = airdrop.find(t => t.symbol === 'SOL');
      return { level: 'block', title: 'This address poisoned your history', detail: POISONED, addr: DUSTER, top: 'You copied',
        evidence: [`First seen ${day(d.t)}, sending you dust (${dust(Number(d.amount) * solUsd(d.t))})`] };
    }
    case 'token': return { level: 'warn', title: `Token: ${TOKEN.symbol}`, detail: "This is a token's address, not a wallet. Never send funds to it: they would be lost.",
      addr: TOKEN.mint, tags: [['Token']], token: true,
      evidence: [
        "Someone can move anyone's balance of it (permanent delegate)",
        'CoinGecko has no market data for it',
        ...(TOKEN.mint_authority ? ['Its supply can still grow (mint authority is set)'] : []),
        ...(TOKEN.freeze_authority ? ["Holders' tokens can be frozen (freeze authority is set)"] : []),
      ] };
    case 'clipper': return { level: 'block', title: 'Your clipboard was changed',
      detail: 'You copied one address, and 700ms later the clipboard held another that only looks like it. Something on this computer may be swapping addresses.',
      addr: FAKE, top: 'On your clipboard now', similar: REAL, similarName: 'What you copied',
      evidence: [`Same first ${LP} and last ${LS} characters, different middle`, 'Do not paste it. Scan this computer for malware before you send anything.'] };
  }
}

// ---------- the app's pieces, in HTML ----------
const icon = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONS = {
  ok: '<circle cx="12" cy="12" r="9"/><path d="M8 12.3l2.7 2.7L16.2 9.5"/>',
  warn: '<path d="M12 3.5l9 16H3z"/><path d="M12 10v4.2M12 17.2v.1"/>',
  block: '<path d="M8.3 3h7.4L21 8.3v7.4L15.7 21H8.3L3 15.7V8.3z"/><path d="M12 7.5v5.5M12 16.4v.1"/>',
  external: '<path d="M14 4.5h5.5V10M19.5 4.5L11 13M17 14v5.5H4.5V7H10"/>',
  coin: '<circle cx="12" cy="12" r="8.5"/><path d="M9.5 9.5h4a1.8 1.8 0 010 3.6h-3a1.8 1.8 0 000 3.6h4M12 7.5v1.8M12 16.7v1.8"/>',
};
const levelIcon = level => `<span class="level-icon ${level}">${icon(ICONS[level])}</span>`;
const solscan = (a, label) => `<a class="link-btn" href="https://solscan.io/account/${a}" target="_blank" rel="noopener">${icon(ICONS.external)}${label}</a>`;
const fpHTML = async a => `<span class="fp" title="This address's private fingerprint">${await fingerprint(a)}</span>`;

// An address as the app draws it: quiet ends, or, next to the address it imitates, the differing characters marked.
function addrHTML(value, other, size = 'm', trusted = false) {
  if (!other) return `<span class="addr ${size}"><span class="end">${value.slice(0, 4)}</span><span class="mid">${value.slice(4, -4)}</span><span class="end">${value.slice(-4)}</span></span>`;
  const { p, s } = endMatch(value, other);
  const mid = [...value.slice(p, value.length - s)].map((ch, i) => ch !== other[p + i] ? `<span class="diff">${ch}</span>` : `<span class="mid">${ch}</span>`).join('');
  return `<span class="addr ${size}${trusted ? ' trusted' : ''}"><span class="same">${value.slice(0, p)}</span>${mid}<span class="same">${value.slice(value.length - s)}</span></span>`;
}

function tokenHTML() {
  const stat = (k, v) => `<div class="tstat"><span>${k}</span><strong>${v}</strong></div>`;
  return `<div class="token">
    <div class="token-head">${icon(ICONS.coin)}<strong>${esc(TOKEN.symbol)}</strong><span class="muted">${esc(TOKEN.name)}</span></div>
    <div class="tstats">${stat('Price', '—')}${stat('Liquidity', '—')}${stat('24h volume', '—')}${stat('Oldest top pool', '—')}${stat('Top 10 holders', '—')}${stat('GT score', '—')}</div>
    <div class="chips">
      <span class="chip ${TOKEN.mint_authority ? 'bad' : ''}">${TOKEN.mint_authority ? 'Can mint more' : 'Fixed supply'}</span>
      <span class="chip ${TOKEN.freeze_authority ? 'bad' : ''}">${TOKEN.freeze_authority ? 'Can freeze' : 'No freeze'}</span>
      ${TOKEN.permanent_delegate ? '<span class="chip bad">Permanent delegate</span>' : ''}
      ${TOKEN.program.startsWith('TokenzQd') ? '<span class="chip">Token-2022</span>' : ''}
    </div>
    <div class="source">Data provided by CoinGecko · authorities read from Solana</div>
  </div>`;
}

async function cardHTML(v) {
  const tags = (v.tags || []).map(([t, k]) => `<span class="tag${k ? ' ' + k : ''}">${esc(t)}</span>`).join('');
  return `<div class="verdict ${v.level}">
    <div class="verdict-head">${levelIcon(v.level)}<div class="verdict-title"><h4>${esc(v.title)}</h4><p>${esc(v.detail)}</p></div></div>
    <div class="verdict-addr">${v.similar ? `<div class="label">${v.top}</div>` : ''}${addrHTML(v.addr, v.similar)}<div class="addr-meta">${await fpHTML(v.addr)}${tags}</div></div>
    ${v.similar ? `<div class="verdict-addr imitates"><div class="label">${esc(v.similarName)}</div>${addrHTML(v.similar, v.addr, 'm', true)}<div class="addr-meta">${await fpHTML(v.similar)}</div></div>` : ''}
    ${v.evidence?.length ? `<ul class="evidence">${v.evidence.map(e => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
    ${v.token ? tokenHTML() : ''}
    <div class="actions">${solscan(v.addr, 'Solscan')}</div>
  </div>`;
}

async function alertHTML(v) {
  return `<div class="alert-win" role="alertdialog" aria-labelledby="alert-title" aria-describedby="alert-detail">
    <span class="lights" aria-hidden="true"><i></i><i></i><i></i></span>
    <header class="alert-head">
      <span class="alert-icon">${icon(ICONS.block)}</span>
      <div>
        <p class="eyebrow"><svg aria-hidden="true"><use href="#mark"/></svg>Midsight stopped this address</p>
        <h3 id="alert-title">${esc(v.title)}</h3>
        <p class="alert-detail" id="alert-detail">${esc(v.detail)}</p>
      </div>
    </header>
    <section class="compare">
      <div class="compare-row bad"><div class="compare-label"><span>${v.top}</span>${await fpHTML(v.addr)}</div>${addrHTML(v.addr, v.similar, 'l')}</div>
      ${v.similar ? `<div class="compare-row good"><div class="compare-label"><span>${esc(v.similarName)}</span>${await fpHTML(v.similar)}</div>${addrHTML(v.similar, v.addr, 'l', true)}</div>
      <p class="compare-hint">The ends match. The middles don't, and neither do the fingerprints.</p>` : ''}
    </section>
    <ul class="evidence">${v.evidence.map(e => `<li>${esc(e)}</li>`).join('')}</ul>
    <footer class="alert-foot">${solscan(v.addr, 'View on Solscan')}<button class="btn-danger" type="button" data-dismiss>I won't paste it</button></footer>
  </div>`;
}

// ---------- the panel and the warning window ----------
const desk = $('#desk');
const panelBody = $('#panel-body');
const layer = $('#alert-layer');
const checks = [];
let trigger = null;

const ago = at => { const s = (Date.now() - at) / 1000; return s < 45 ? 'just now' : `${Math.max(1, Math.round(s / 60))} min ago`; };

async function renderPanel() {
  if (!checks.length) {
    panelBody.innerHTML = `<div class="panel-empty"><svg class="mark" aria-hidden="true"><use href="#mark"/></svg><h4>Copy a Solana address anywhere</h4><p>Midsight checks it as you copy, against your wallets, your address book and your wallet's history.</p></div>`;
    return;
  }
  const [latest, ...rest] = checks;
  const earlier = await Promise.all(rest.slice(0, 5).map(async c => `<div class="recent-row">${levelIcon(c.v.level)}
    <span class="recent-main"><span class="recent-title">${esc(c.v.title)}</span>${addrHTML(c.v.addr, null, 's')}</span>
    <span class="recent-side">${await fpHTML(c.v.addr)}<time>${ago(c.at)}</time></span></div>`));
  panelBody.innerHTML = await cardHTML(latest.v) + (earlier.length ? `<section class="recent"><h4>Earlier</h4>${earlier.join('')}</section>` : '');
  panelBody.scrollTop = 0;
}

async function check(kind) {
  const v = judge(kind);
  checks.unshift({ v, at: Date.now() });
  desk.classList.toggle('desk-red', v.level === 'block');
  await renderPanel();
  if (v.level === 'block') await openAlert(v);
  else closeAlert(false);
}

async function openAlert(v) {
  layer.innerHTML = await alertHTML(v);
  layer.hidden = false;
  layer.querySelector('[data-dismiss]').focus({ preventScroll: true });
  const r = layer.firstElementChild.getBoundingClientRect();
  if (getComputedStyle(layer).position !== 'fixed' && (r.top < 70 || r.top > innerHeight - 160)) {
    desk.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
  }
}
function closeAlert(refocus = true) {
  if (layer.hidden) return;
  layer.hidden = true;
  layer.innerHTML = '';
  if (refocus) trigger?.focus({ preventScroll: true });
}
layer.addEventListener('click', e => { if (e.target === layer || e.target.closest('[data-dismiss]')) closeAlert(); });
addEventListener('keydown', e => { if (e.key === 'Escape') closeAlert(); });

function flash(btn) {
  const label = btn.querySelector('span');
  const old = label.textContent;
  btn.classList.add('done'); label.textContent = 'Copied';
  setTimeout(() => { btn.classList.remove('done'); label.textContent = old; }, 1300);
}
function panelIntoView() {
  const r = $('#panel').getBoundingClientRect();
  if (r.top > innerHeight - 140 || r.bottom < 90) $('#panel').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
}

desk.addEventListener('click', async ev => {
  const btn = ev.target.closest('button.copy');
  if (!btn) return;
  trigger = btn;
  flash(btn);
  for (const r of desk.querySelectorAll('.act.active')) r.classList.remove('active');
  btn.closest('.act')?.classList.add('active');
  const row = btn.dataset.copy === 'row' ? rows[+btn.dataset.row] : null;
  const kind = btn.dataset.copy === 'self' ? 'self' : btn.dataset.copy === 'token' ? 'token'
    : row.cp === FAKE ? 'fake' : row.cp === REAL ? 'real' : 'duster';
  const clipper = $('#clipper');
  if (kind === 'real' && clipper.checked) {
    clipper.checked = false;
    await check('real');
    setTimeout(() => check('clipper'), 700);
    return;
  }
  await check(kind);
  if (judge(kind).level !== 'block') panelIntoView();
});

// ---------- "Get Midsight" downloads the installer for this computer ----------
// In index.html the two Get Midsight buttons are plain links to the Mac installer, so they download even
// before this runs. On a Windows PC they get the Windows installer instead; on phones, tablets and Linux,
// which have nothing to install, they go to the Get section. iPads report themselves as Macs, hence the touch check.
function getLinks() {
  const ua = navigator.userAgent, platform = navigator.userAgentData?.platform || navigator.platform || '';
  const mobile = navigator.userAgentData?.mobile || /iPhone|iPad|iPod|Android|Mobile/.test(ua);
  const os = mobile ? null : /Win/i.test(platform) || /Windows NT/.test(ua) ? 'win'
    : (/Mac/i.test(platform) || /Macintosh/.test(ua)) && navigator.maxTouchPoints < 2 ? 'mac' : null;
  const file = os && $(`#get a[data-os="${os}"]`);
  for (const a of document.querySelectorAll('a[data-get]')) {
    if (file) {
      a.href = file.getAttribute('href');
      a.setAttribute('download', '');
      a.title = file.textContent.trim();
      if (a.closest('.ctas')) a.textContent = os === 'mac' ? 'Get Midsight for Mac' : 'Get Midsight for Windows';
    } else {
      a.href = '#get';
      a.removeAttribute('download');
      a.removeAttribute('title');
    }
  }
}

getLinks();
renderActivity();
renderPanel();
buildEye();
