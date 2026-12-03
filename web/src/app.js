import { DATA } from './data/cases.js';

const $ = (s, el = document) => el.querySelector(s);
const NS = 'http://www.w3.org/2000/svg';
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

// Set this to the deployed Worker (e.g. https://api.midsight.app) once it exists.
const API_BASE = 'https://api.midsight.app';

// ---------- the two addresses everything is built around ----------
const B = DATA.cases.cryptocom;
const A = DATA.cases.gate;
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

// ---------- hero: the eye, drawn with the two real addresses ----------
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

// ---------- the replay console (case B) ----------
const T = B.transfers;
const byTx = prefix => T.filter(t => t.tx.startsWith(prefix));
const paid = T.find(t => t.cp === REAL && t.dir === 'out');
const fakeDust = T.find(t => t.cp === FAKE && t.dir === 'in');
const forged = T.filter(t => t.cp === FAKE && t.dir === 'out' && t.mint === TOKEN.mint);
const airdropTx = T.find(t => t.dir === 'in' && t.mint === TOKEN.mint).tx;
const airdrop = byTx(airdropTx);
const DUSTER = airdrop[0].cp;
const delegate = TOKEN.permanent_delegate;

const rows = [
  ...forged.slice().reverse().map(t => ({ dir: 'out', time: t.t, cp: t.cp, lines: [[t.amount, symOf(t)]], copy: FAKE, focus: 'forged' })),
  { dir: 'in', time: fakeDust.t, cp: FAKE, lines: [[fakeDust.amount, 'SOL']], copy: FAKE, focus: 'dust' },
  { dir: 'in', time: airdrop[0].t, cp: DUSTER,
    lines: [[airdrop.filter(t => t.mint === TOKEN.mint).reduce((s, t) => s + Number(t.amount), 0), TOKEN.symbol], ...airdrop.filter(t => t.symbol === 'SOL').map(t => [t.amount, 'SOL'])],
    copy: DUSTER, token: TOKEN.mint },
  { dir: 'out', time: paid.t, cp: REAL, lines: [[paid.amount, 'SOL']], copy: REAL },
];
const shownTx = new Set([...forged, fakeDust, ...airdrop, paid].map(t => t.tx));
const before = T.filter(t => t !== LOSS);
const hiddenCount = before.filter(t => !shownTx.has(t.tx)).length;

const ICON_OUT = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12L12 4M6 4h6v6"/></svg>';
const ICON_IN = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4L4 12M10 12H4V6"/></svg>';

function renderActivity() {
  $('#wallet-addr').textContent = short(SELF, 4, 4);
  $('#victim-short').textContent = short(SELF, 4, 4);
  const fakeRows = rows.filter(r => r.lines.some(l => l[1] === TOKEN.symbol)).length;
  $('#hidden-count').textContent = `${fakeRows} of the SOL amounts above aren't SOL. ${hiddenCount} spam transfers from other addresses are hidden. Times are UTC.`;
  $('#activity').innerHTML = rows.map((r, i) => {
    const [first, ...rest] = r.lines;
    const sign = r.dir === 'out' ? '−' : '+';
    return `<li class="act" data-row="${i}">
      <span class="act-icon">${r.dir === 'out' ? ICON_OUT : ICON_IN}</span>
      <span class="act-main">
        <span class="act-what">${r.dir === 'out' ? 'Sent' : 'Received'}</span>
        <span class="act-who">${r.dir === 'out' ? 'To' : 'From'} ${short(r.cp, 4, 5)}</span>
      </span>
      <span class="act-amt">${sign}${fmtAmount(first[0])} <span class="act-sym">${esc(first[1])}</span>${rest.map(l => `<small>${sign}${fmtAmount(l[0])} ${esc(l[1])}</small>`).join('')}<small>${hms(r.time)}</small></span>
      <span class="copy-cell"><button class="copy" type="button" data-copy="row" data-row="${i}" aria-label="Copy ${short(r.cp, 4, 5)} (demo, your clipboard is not touched)"><span>Copy</span></button>${r.token ? `<br><button class="copy copy-token" type="button" data-copy="token" data-row="${i}" aria-label="Copy the token address (demo)"><span>Copy token</span></button>` : ''}</span>
    </li>`;
  }).join('');
}

function addrHTML(addr, ref, kind) {
  const { p, s } = ref ? endMatch(addr, ref) : { p: addr.length, s: 0 };
  return [...addr].map((c, i) => {
    if (!ref) return c;
    if (i < p || i >= addr.length - s) return `<span class="e">${c}</span>`;
    return kind === 'fake' ? `<span class="x">${c}</span>` : `<span class="q">${c}</span>`;
  }).join('');
}
const addrRow = async (label, addr, ref, kind) =>
  `<div class="cmp-row"><span class="cmp-k">${label}</span><span><span class="addr">${addrHTML(addr, ref, kind)}</span><span class="fp" title="Private fingerprint">${await fingerprint(addr)}</span></span></div>`;

const foot = what => `<div class="mid-foot">${what}</div>`;
const CG = '<a href="https://www.coingecko.com/en/api" rel="noopener">Data by CoinGecko</a>';

async function verdict(kind, focus) {
  const { p, s } = endMatch(FAKE, REAL);
  const dustGap = secs(fakeDust.t) - secs(paid.t);
  switch (kind) {
    case 'idle': return { tone: 'idle', html: `
      <div class="verdict-head"><span class="big-pip"></span><div>
        <div class="verdict-title">Watching your clipboard</div>
        <p class="verdict-text">Copy an address from the wallet. Midsight checks it against this wallet's own history before you get a chance to paste it.</p></div></div>
      <div class="verdict-section"><div class="vs-label">What it knows about this wallet</div>
        <ul class="idle-list"><li>Its address, ${short(SELF, 4, 4)}, entered on first launch</li><li>Every transfer in and out for the last 90 days, from CoinGecko</li><li>Who signed each outgoing transfer, from Solana</li></ul></div>` };

    case 'self': return { tone: 'green', html: `
      <div class="verdict-head"><span class="big-pip"></span><div>
        <div class="verdict-title">Your wallet</div>
        <p class="verdict-text">This is Main wallet, the one you set up. Safe to paste where you want to receive funds.</p></div></div>
      <div class="verdict-section"><div class="cmp">${await addrRow('You copied', SELF)}</div></div>` };

    case 'real': return { tone: 'green', html: `
      <div class="verdict-head"><span class="big-pip"></span><div>
        <div class="verdict-title">Paid before</div>
        <p class="verdict-text">You sent ${fmtAmount(paid.amount)} SOL to this address on 3 Dec 2025 at ${hms(paid.t)}, and you signed it yourself.</p></div></div>
      <div class="verdict-section"><div class="cmp">${await addrRow('You copied', REAL)}</div></div>
      <div class="verdict-section"><div class="vs-label">Worth knowing</div><ul class="evidence">
        <li>A lookalike of this address has contacted you: <span class="mono-inline">${short(FAKE, 8, 6)}</span> sent you dust at ${hms(fakeDust.t)}. Midsight will stop you if you copy that one.</li></ul></div>
      ${foot(`${CG}: transfers. Solana RPC: signers.`)}` };

    case 'fake': return { tone: 'red', html: `
      <div class="verdict-head"><span class="big-pip"></span><div>
        <div class="verdict-title">Lookalike address</div>
        <p class="verdict-text">This is not the address you paid. It shares the first ${p} and last ${s} characters with the address you sent ${fmtAmount(paid.amount)} SOL at ${hms(paid.t)}, and differs in the middle.</p></div></div>
      <div class="verdict-section"><div class="cmp">
        ${await addrRow('You copied', FAKE, REAL, 'fake')}
        ${await addrRow('You paid', REAL, FAKE, 'real')}
      </div></div>
      <div class="verdict-section"><div class="vs-label">Evidence</div><ul class="evidence">
        <li class="${focus === 'dust' ? 'hl' : ''}"><span><b>Dust sender.</b> It first reached you at ${hms(fakeDust.t)} with ${fakeDust.amount} SOL, ${dustGap} seconds after your payment.</span></li>
        <li class="${focus === 'forged' ? 'hl' : ''}"><span><b>Forged history.</b> Your history shows two payments to it, ${forged.map(t => fmtAmount(t.amount)).join(' and ')} of a token that displays as SOL but isn't. You signed neither. The lookalike and <span class="mono-inline">${short(delegate, 4, 4)}</span>, which controls that token, did. CoinGecko doesn't list the token.</span></li>
        <li class="na"><span>Your clipboard is unchanged. Midsight warns; it never edits what you copied.</span></li>
      </ul></div>
      ${foot(`${CG}: transfers and token listing. Solana RPC: signers. Emoji fingerprints are keyed to your computer, so a lookalike can't copy them.`)}` };

    case 'duster': return { tone: 'red', html: `
      <div class="verdict-head"><span class="big-pip"></span><div>
        <div class="verdict-title">Dust sender</div>
        <p class="verdict-text">Don't send anything here. This address first reached you at ${hms(airdrop[0].t)} with dust and a fake token, and you have never paid it.</p></div></div>
      <div class="verdict-section"><div class="cmp">${await addrRow('You copied', DUSTER)}</div></div>
      <div class="verdict-section"><div class="vs-label">Evidence</div><ul class="evidence">
        <li><span><b>Dust.</b> ${airdrop.filter(t => t.symbol === 'SOL').map(t => `${t.amount} SOL`).join(', ')}, worth well under $0.01.</span></li>
        <li><span><b>Fake token.</b> It also sent you ${fmtAmount(airdrop.filter(t => t.mint === TOKEN.mint).reduce((a, t) => a + Number(t.amount), 0))} of a token that displays as SOL but isn't. That token was later moved out of your account to forge payments to a lookalike.</span></li>
      </ul></div>
      ${foot(`${CG}: transfers and prices.`)}` };

    case 'token': {
      const supply = (BigInt(TOKEN.supply) / 10n ** BigInt(TOKEN.decimals)).toLocaleString('en-US');
      return { tone: 'red', html: `
      <div class="verdict-head"><span class="big-pip"></span><div>
        <div class="verdict-title">Token check: high risk</div>
        <p class="verdict-text">${esc(TOKEN.name)}. Its symbol displays as SOL, but this is not SOL.</p></div></div>
      <div class="verdict-section"><div class="cmp">${await addrRow('You copied', TOKEN.mint)}</div></div>
      <div class="verdict-section"><div class="vs-label">Evidence</div><ul class="evidence">
        <li><span><b>Unknown to CoinGecko.</b> No listing, no pools, no price.</span></li>
        <li><span><b>Fake letters.</b> The symbol is ${[...TOKEN.symbol].map(c => c.charCodeAt(0) < 128 ? c : `Armenian ${c} (U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')})`).join(', ')}.</span></li>
        <li><span><b>Permanent delegate.</b> It's a Token-2022 token, and <span class="mono-inline">${short(delegate, 4, 4)}</span> can move it out of any holder's account, yours included.</span></li>
        <li><span><b>Endless supply.</b> ${supply} tokens, the most the token program allows.</span></li>
      </ul></div>
      ${foot(`${CG}: token info. Solana RPC: mint account.`)}` };
    }

    case 'clipper': return { tone: 'red', html: `
      <div class="verdict-head"><span class="big-pip"></span><div>
        <div class="verdict-title">Your clipboard was changed</div>
        <p class="verdict-text">You copied the address you paid at ${hms(paid.t)}. Less than a second later your clipboard held a lookalike instead. Something on this computer may be rewriting copied addresses.</p></div></div>
      <div class="verdict-section"><div class="cmp">
        ${await addrRow('You copied', REAL, FAKE, 'real')}
        ${await addrRow('Clipboard now', FAKE, REAL, 'fake')}
      </div></div>
      <div class="verdict-section"><div class="vs-label">What to do</div><ul class="evidence">
        <li><span>Don't paste. Midsight never writes to the clipboard, so the change came from something else.</span></li>
        <li><span>Run a malware scan before you send anything from this computer.</span></li>
      </ul></div>` };
  }
}

const desk = $('#desk');
const mid = $('#mid');
const midBody = $('#mid-body');
let showSeq = 0;
async function show(kind, focus) {
  const seq = ++showSeq;
  const v = await verdict(kind, focus);
  if (seq !== showSeq) return;
  mid.className = `win win-mid v-${v.tone}`;
  midBody.innerHTML = v.html;
  desk.dataset.state = v.tone;
}

function rememberActive(rowEl) {
  for (const r of document.querySelectorAll('.act.active')) r.classList.remove('active');
  rowEl?.classList.add('active');
}
function flash(btn) {
  const label = btn.querySelector('span');
  const old = label.textContent;
  btn.classList.add('done'); label.textContent = 'Copied';
  setTimeout(() => { btn.classList.remove('done'); label.textContent = old; }, 1300);
}
function bringIntoView() {
  const r = mid.getBoundingClientRect();
  if (r.top > innerHeight - 120 || r.bottom < 80) mid.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
}

desk.addEventListener('click', async ev => {
  const btn = ev.target.closest('button.copy');
  if (!btn) return;
  flash(btn);
  const rowEl = btn.closest('.act');
  rememberActive(rowEl);
  const r = rowEl ? rows[+btn.dataset.row] : null;
  let kind, focus;
  if (btn.dataset.copy === 'self') kind = 'self';
  else if (btn.dataset.copy === 'token') kind = 'token';
  else if (r.copy === FAKE) { kind = 'fake'; focus = r.focus; }
  else if (r.copy === REAL) kind = 'real';
  else kind = 'duster';

  if (kind === 'real' && $('#clipper').checked) {
    await show('real');
    bringIntoView();
    setTimeout(() => show('clipper'), 450);
    return;
  }
  await show(kind, focus);
  bringIntoView();
});

// ---------- case A: the Gate.io timeline and alignment ----------
function renderGate() {
  const TA = A.transfers;
  const gateReal = TA.find(t => t.dir === 'out').cp;
  const lookalikes = [];
  for (const t of TA) if (t.dir === 'in' && t.cp !== gateReal && t.cp.slice(-4) === gateReal.slice(-4) && !lookalikes.includes(t.cp)) lookalikes.push(t.cp);
  const idx = a => lookalikes.indexOf(a) + 1;
  const firstPay = TA.find(t => t.cp === gateReal);
  const outs = TA.filter(t => t.dir === 'out' && t.cp !== gateReal);
  const lossT = outs[outs.length - 1];
  const tail = TA.filter(t => secs(t.t) <= secs(lossT.t));
  $('#gate-short').textContent = short(A.wallet, 4, 4);

  // SVG timeline
  const t0 = secs(firstPay.t) - 12, t1 = secs(lossT.t) + 16;
  const X0 = 110, X1 = 1180, AX = 170;
  const x = t => X0 + (secs(t) - t0) / (t1 - t0) * (X1 - X0);
  let g = '';
  for (let s = Math.ceil(t0 / 30) * 30; s <= t1; s += 30) {
    const xx = X0 + (s - t0) / (t1 - t0) * (X1 - X0);
    const label = new Date(s * 1000).toISOString().slice(11, 19);
    g += `<line class="tl-grid" x1="${xx}" x2="${xx}" y1="40" y2="300"/><text class="tl-time" x="${xx}" y="326" text-anchor="middle">${label}</text>`;
  }
  g += `<line class="tl-axis" x1="${X0 - 10}" x2="${X1}" y1="${AX}" y2="${AX}"/>`;
  g += `<text class="tl-lane" x="0" y="${AX - 10}">You sent</text><text class="tl-lane" x="0" y="${AX + 22}">You received</text>`;
  g += `<text class="tl-sub" x="0" y="${AX + 60}">Circles: which</text><text class="tl-sub" x="0" y="${AX + 76}">lookalike sent dust</text>`;
  const labelled = new Set();
  for (const t of tail) {
    const xx = x(t.t);
    if (t.dir === 'out') {
      const isReal = t.cp === gateReal, isLoss = t === lossT;
      const h = isLoss ? 128 : 74;
      const cls = isReal ? 'tl-green' : 'tl-red';
      g += `<line class="tl-stem ${cls}" x1="${xx}" x2="${xx}" y1="${AX}" y2="${AX - h}"/><circle class="${cls}" cx="${xx}" cy="${AX - h}" r="${isLoss ? 7 : 5}"/>`;
      const text = isReal ? `You pay Gate.io ${fmtAmount(t.amount)} ${t.symbol}` : isLoss ? `${fmtAmount(t.amount)} ${t.symbol}` : `${fmtAmount(t.amount)} ${t.symbol} test`;
      const sub = isReal ? hms(t.t) : `to lookalike ${idx(t.cp)}, ${hms(t.t)}`;
      const anchor = isLoss ? 'end' : 'start';
      const dx = isLoss ? -14 : 12;
      g += `<text class="tl-label ${isReal ? '' : 'tl-red-text'}" x="${xx + dx}" y="${AX - h + 4}" text-anchor="${anchor}" ${isLoss ? 'style="font-size:18px;font-weight:750"' : ''}>${text}</text><text class="tl-sub" x="${xx + dx}" y="${AX - h + 22}" text-anchor="${anchor}">${sub}</text>`;
    } else {
      const n = idx(t.cp);
      const cls = n ? 'tl-red' : 'tl-grey';
      const depth = n ? [0, 40, 92, 40][n] : 22;
      g += `<line class="tl-stem ${cls}" x1="${xx}" x2="${xx}" y1="${AX}" y2="${AX + depth}"/>`;
      if (n) {
        g += `<circle class="tl-red" cx="${xx}" cy="${AX + depth + 9}" r="9"/><text x="${xx}" y="${AX + depth + 13}" text-anchor="middle" style="font:700 11px var(--sans);fill:#fff">${n}</text>`;
        if (!labelled.has(n)) {
          labelled.add(n);
          const dt = secs(t.t) - secs(firstPay.t);
          g += `<text class="tl-sub" x="${xx}" y="${AX + depth + 36}" text-anchor="middle">+${dt} s</text>`;
        }
      }
    }
  }
  $('#timeline').innerHTML = `<svg viewBox="0 0 1200 336">${g}</svg><ol class="tl-list">${tail.filter(t => t.dir === 'out' || idx(t.cp)).map(t => {
    const n = idx(t.cp);
    const isReal = t.cp === gateReal;
    const what = t.dir === 'out'
      ? (isReal ? `You pay your Gate.io deposit address ${fmtAmount(t.amount)} ${t.symbol}` : `You send ${fmtAmount(t.amount)} ${t.symbol} to lookalike ${n}`)
      : `Lookalike ${n} sends ${t.amount} ${t.symbol} of dust`;
    return `<li><time>${hms(t.t)}</time><span class="pip ${isReal ? 'pip-green' : 'pip-red'}"></span><span>${what}</span></li>`;
  }).join('')}</ol>`;

  // Alignment
  const paidTo = a => outs.filter(t => t.cp === a);
  const firstIn = a => TA.find(t => t.cp === a && t.dir === 'in');
  const rowHTML = (addr, who, sub, cls, shortSame) => {
    const { p, s } = addr === gateReal ? { p: 44, s: 0 } : endMatch(addr, gateReal);
    // <wbr> after character 22: every row breaks at the same place when the column is too narrow for one line
    const chars = [...addr].map((c, i) => ((i < p || i >= addr.length - s) ? `<span class="m">${c}</span>` : `<span class="d">${c}</span>`) + (i === 21 ? '<wbr>' : '')).join('');
    return `<div class="al-row ${cls}"><div class="al-who">${who}<small>${sub}</small></div><div class="al-addr"><span class="al-text">${chars}</span></div><div class="al-short ${shortSame ? 'same' : ''}">${short(addr, 4, 4)}</div></div>`;
  };
  const sameShort = a => short(a, 4, 4) === short(gateReal, 4, 4);
  let html = `<div class="al-row al-head"><div></div><div>Full address. Bold characters match the Gate.io address.</div><div style="text-align:right">Shown as</div></div>`;
  html += rowHTML(gateReal, 'Gate.io deposit', `You paid ${fmtAmount(firstPay.amount)} ${firstPay.symbol} at ${hms(firstPay.t)}`, 'real', false);
  for (const a of lookalikes) {
    const { p, s } = endMatch(a, gateReal);
    const paidRows = paidTo(a);
    const sub = paidRows.length
      ? `You sent it ${paidRows.map(t => `${fmtAmount(t.amount)} ${t.symbol}`).join(' and ')}`
      : `Dust at ${hms(firstIn(a).t)}. First ${p}, last ${s} match`;
    html += rowHTML(a, `Lookalike ${idx(a)}`, sub, paidRows.length ? 'paid' : '', sameShort(a));
  }
  $('#align').innerHTML = html;
  const paidLook = lookalikes.find(a => paidTo(a).length);
  $('#diff-count').textContent = [...paidLook].filter((c, i) => c !== gateReal[i]).length;
}

// ---------- API status ----------
async function apiStatus() {
  const el = $('#api-status');
  const set = (pip, text) => { el.innerHTML = `<span class="pip pip-${pip}"></span>Midsight API: ${text}`; };
  try {
    const res = await fetch(API_BASE + '/v1/health', { signal: AbortSignal.timeout(5000) });
    const body = res.ok ? await res.json() : null;
    body?.ok ? set('green', 'online') : set('red', 'not responding');
  } catch { set('red', 'not responding'); }
}

renderActivity();
show('idle');
renderGate();
buildEye();
apiStatus();
