// Turns the app screenshots into the site's images: sRGB, cropped where a full
// window would be too small to read, WebP. Run from web/: node scripts/shots.mjs
// Sources live outside git in ../shots/2026-12-08-film/site/ (Retina captures of the
// Mac app with the demo wallet, from the demo film; see the README). Outputs go to src/img/ and are committed.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SRC = new URL('../../shots/2026-12-08-film/site/', import.meta.url).pathname;
const OUT = new URL('../src/img/', import.meta.url).pathname;
const SRGB = '/System/Library/ColorSync/Profiles/sRGB Profile.icc';

// crop: [x, y, w, h] in source pixels; width: output width in pixels (2x the CSS size it is shown at);
// white: flatten on white (the panel's glass is translucent)
const SHOTS = [
  { src: 'alert-lookalike.png', out: 'alert-lookalike.webp', width: 1200 },
  { src: 'alert-poisoned.png', out: 'alert-poisoned.webp', width: 1200 },
  { src: 'alert-hijack.png', out: 'alert-hijack.webp', width: 1200 },
  { src: 'panel-token.png', out: 'token-check.webp', crop: [0, 0, 760, 1182], width: 760, white: true },
  { src: 'address-book.png', out: 'address-book.webp', crop: [600, 150, 1430, 646], width: 1430 },
];

const tmp = mkdtempSync(join(tmpdir(), 'shots-'));
try {
  for (const s of SHOTS) {
    const t = join(tmp, s.out.replace('.webp', '.png'));
    // The captures carry a BT.2020 profile; match them to sRGB so the colours hold in every browser.
    execFileSync('sips', ['-m', SRGB, SRC + s.src, '--out', t], { stdio: 'ignore' });
    const args = ['-q', '86', '-alpha_q', '100', '-m', '6', '-metadata', 'none'];
    if (s.white) args.push('-blend_alpha', '0xffffff');
    if (s.crop) args.push('-crop', ...s.crop.map(String));
    args.push('-resize', String(s.width), '0', t, '-o', OUT + s.out);
    execFileSync('cwebp', args, { stdio: 'ignore' });
    console.log(s.out, Math.round(statSync(OUT + s.out).size / 1024) + ' KB');
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
