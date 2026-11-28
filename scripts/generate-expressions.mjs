import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const INPUT_RAW = path.join(ROOT, 'assets', 'face_normal_raw.png');
const OUT_DIR = path.join(ROOT, 'web', 'public', 'textures');

// Eye centers & full outer-lash coverage in 1024x1024 face_normal_raw.png (ortho_scale = 0.40)
const LEFT_EYE = { cx: 224, cy: 626, rx: 220, ry: 152, lashDir: -1 };
const RIGHT_EYE = { cx: 798, cy: 632, rx: 220, ry: 152, lashDir: 1 };

function isSkinPixel(r, g, b) {
  return r > 202 && g > 162 && b > 138 && r - b > 14 && r - b < 88;
}

/**
 * Selective skin-only bilateral smoothing removes faint AI-scan crease lines
 * on forehead/cheeks/chin while preserving razor-sharp eyes, brows, and smile.
 */
function smoothSkinOnly(rgba, width, height) {
  let src = new Uint8Array(rgba);
  let dst = new Uint8Array(rgba.length);
  const radius = 3;

  for (let pass = 0; pass < 2; pass++) {
    dst.set(src);
    for (let y = radius; y < height - radius; y++) {
      for (let x = radius; x < width - radius; x++) {
        const idx = (y * width + x) * 4;
        const r0 = src[idx];
        const g0 = src[idx + 1];
        const b0 = src[idx + 2];
        if (src[idx + 3] < 200 || !isSkinPixel(r0, g0, b0)) continue;

        let sr = 0;
        let sg = 0;
        let sb = 0;
        let sw = 0;
        for (let dy = -radius; dy <= radius; dy++) {
          for (let dx = -radius; dx <= radius; dx++) {
            const ni = ((y + dy) * width + (x + dx)) * 4;
            const r = src[ni];
            const g = src[ni + 1];
            const b = src[ni + 2];
            if (!isSkinPixel(r, g, b)) continue;
            const diff = Math.abs(r - r0) + Math.abs(g - g0) + Math.abs(b - b0);
            if (diff > 36) continue;
            const w = 1.0 / (1.0 + diff * 0.12);
            sr += r * w;
            sg += g * w;
            sb += b * w;
            sw += w;
          }
        }
        if (sw > 0) {
          dst[idx] = Math.round(sr / sw);
          dst[idx + 1] = Math.round(sg / sw);
          dst[idx + 2] = Math.round(sb / sw);
        }
      }
    }
    src = new Uint8Array(dst);
  }
  return Buffer.from(src);
}

function buildNormalEnhanceSvg() {
  // Luminous extra eye catchlights & subtle warm anime cheek blush
  return `
<svg width="1024" height="1024" viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <radialGradient id="softBlush" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#ff7a9e" stop-opacity="0.22" />
      <stop offset="100%" stop-color="#ff7a9e" stop-opacity="0" />
    </radialGradient>
  </defs>
  <ellipse cx="185" cy="805" rx="95" ry="52" fill="url(#softBlush)" />
  <ellipse cx="838" cy="805" rx="95" ry="52" fill="url(#softBlush)" />
  <circle cx="204" cy="602" r="14" fill="#ffffff" opacity="0.88" />
  <circle cx="778" cy="606" r="14" fill="#ffffff" opacity="0.88" />
</svg>`;
}

function buildSkinCoverSvg() {
  return `
<svg width="1024" height="1024" viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="skinGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#f9dcc9" />
      <stop offset="55%" stop-color="#fad6bf" />
      <stop offset="100%" stop-color="#fbd0b8" />
    </linearGradient>
    <filter id="softEdge" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="10" />
    </filter>
  </defs>
  <g filter="url(#softEdge)">
    <ellipse cx="${LEFT_EYE.cx}" cy="${LEFT_EYE.cy}" rx="${LEFT_EYE.rx}" ry="${LEFT_EYE.ry}" fill="url(#skinGrad)" />
    <ellipse cx="${RIGHT_EYE.cx}" cy="${RIGHT_EYE.cy}" rx="${RIGHT_EYE.rx}" ry="${RIGHT_EYE.ry}" fill="url(#skinGrad)" />
  </g>
</svg>`;
}

function buildBlinkEyesSvg() {
  const drawClosedEye = (e) => {
    const x0 = e.cx - 110;
    const x1 = e.cx + 110;
    const y0 = e.cy - 2;
    const yCtrl = e.cy + 56;
    const wingX = e.lashDir < 0 ? x0 - 28 : x1 + 28;
    const wingStart = e.lashDir < 0 ? x0 + 6 : x1 - 6;
    return `
      <path d="M ${x0} ${y0} Q ${e.cx} ${yCtrl} ${x1} ${y0}"
            fill="none" stroke="#42241a" stroke-width="18" stroke-linecap="round"/>
      <path d="M ${wingStart} ${y0 + 4} Q ${(wingStart + wingX) / 2} ${y0 + 1} ${wingX} ${y0 - 14}"
            fill="none" stroke="#42241a" stroke-width="12" stroke-linecap="round"/>
      <path d="M ${e.cx - 52} ${e.cy - 86} Q ${e.cx} ${e.cy - 108} ${e.cx + 52} ${e.cy - 86}"
            fill="none" stroke="#d9534f" stroke-width="5.5" stroke-linecap="round" opacity="0.45"/>
    `;
  };
  return `
<svg width="1024" height="1024" viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg">
  ${drawClosedEye(LEFT_EYE)}
  ${drawClosedEye(RIGHT_EYE)}
</svg>`;
}

function buildHappyEyesSvg() {
  const drawSmileEye = (e) => {
    const x0 = e.cx - 110;
    const x1 = e.cx + 110;
    const y0 = e.cy + 24;
    const yCtrl = e.cy - 64;
    const wingX = e.lashDir < 0 ? x0 - 28 : x1 + 28;
    const wingStart = e.lashDir < 0 ? x0 + 8 : x1 - 8;
    return `
      <path d="M ${x0} ${y0} Q ${e.cx} ${yCtrl} ${x1} ${y0}"
            fill="none" stroke="#42241a" stroke-width="20" stroke-linecap="round"/>
      <path d="M ${wingStart} ${y0 - 6} Q ${(wingStart + wingX) / 2} ${y0 - 14} ${wingX} ${y0 - 28}"
            fill="none" stroke="#42241a" stroke-width="13" stroke-linecap="round"/>
    `;
  };
  return `
<svg width="1024" height="1024" viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <radialGradient id="blush" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#ff6b96" stop-opacity="0.52" />
      <stop offset="65%" stop-color="#ff85a8" stop-opacity="0.22" />
      <stop offset="100%" stop-color="#ff85a8" stop-opacity="0" />
    </radialGradient>
  </defs>
  <ellipse cx="185" cy="805" rx="115" ry="60" fill="url(#blush)" />
  <ellipse cx="838" cy="805" rx="115" ry="60" fill="url(#blush)" />
  ${drawSmileEye(LEFT_EYE)}
  ${drawSmileEye(RIGHT_EYE)}
</svg>`;
}

function starPath(cx, cy, rOuter, rInner) {
  const pts = [];
  for (let i = 0; i < 8; i++) {
    const ang = (i * Math.PI) / 4;
    const r = i % 2 === 0 ? rOuter : rInner;
    pts.push(`${(cx + Math.cos(ang) * r).toFixed(1)},${(cy + Math.sin(ang) * r).toFixed(1)}`);
  }
  return `M ${pts.join(' L ')} Z`;
}

function buildHuntStarsSvg() {
  return `
<svg width="1024" height="1024" viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <filter id="glow" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="5" result="blur" />
      <feMerge>
        <feMergeNode in="blur" />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    </filter>
  </defs>
  <g filter="url(#glow)">
    <path d="${starPath(244, 636, 40, 10)}" fill="#fff8d6" />
    <path d="${starPath(284, 680, 17, 5)}" fill="#ffd166" />
    <path d="${starPath(778, 640, 40, 10)}" fill="#fff8d6" />
    <path d="${starPath(818, 684, 17, 5)}" fill="#ffd166" />
  </g>
</svg>`;
}

async function main() {
  if (!fs.existsSync(INPUT_RAW)) {
    throw new Error(`Missing baked face raw PNG: ${INPUT_RAW}`);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const { data, info } = await sharp(INPUT_RAW)
    .resize(1024, 1024)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const smoothedRaw = smoothSkinOnly(data, info.width, info.height);
  const cleanBase = sharp(smoothedRaw, {
    raw: { width: info.width, height: info.height, channels: 4 },
  });

  // 1. Normal (enhanced luminous anime skin + catchlights)
  await cleanBase
    .clone()
    .composite([{ input: Buffer.from(buildNormalEnhanceSvg()), blend: 'over' }])
    .jpeg({ quality: 92, mozjpeg: true })
    .toFile(path.join(OUT_DIR, 'face_normal.jpg'));

  // 2. Blink / Sleep
  const skinCover = Buffer.from(buildSkinCoverSvg());
  const blinkLines = Buffer.from(buildBlinkEyesSvg());
  await cleanBase
    .clone()
    .composite([
      { input: skinCover, blend: 'over' },
      { input: blinkLines, blend: 'over' },
    ])
    .jpeg({ quality: 92, mozjpeg: true })
    .toFile(path.join(OUT_DIR, 'face_blink.jpg'));

  // 3. Happy (Petting)
  const happyLines = Buffer.from(buildHappyEyesSvg());
  await cleanBase
    .clone()
    .composite([
      { input: skinCover, blend: 'over' },
      { input: happyLines, blend: 'over' },
    ])
    .jpeg({ quality: 92, mozjpeg: true })
    .toFile(path.join(OUT_DIR, 'face_happy.jpg'));

  // 4. Hunting (Sparkle pupils)
  const huntStars = Buffer.from(buildHuntStarsSvg());
  await cleanBase
    .clone()
    .composite([{ input: huntStars, blend: 'over' }])
    .jpeg({ quality: 92, mozjpeg: true })
    .toFile(path.join(OUT_DIR, 'face_hunt.jpg'));

  console.log('Generated 4 anime-refined face textures in', OUT_DIR);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
