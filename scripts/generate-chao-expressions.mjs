import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const INPUT_RAW = path.join(ROOT, 'assets', 'chao_face_normal_raw.png');
const OUT_DIR = path.join(ROOT, 'web', 'public', 'textures');

// Verified eye bounding boxes in 1024x1024 chao_face_normal_raw.png (eyebrows strictly above y=395)
const LEFT_EYE = { cx: 282, cy: 486, rx: 140, ry: 80, lashDir: -1 };
const RIGHT_EYE = { cx: 708, cy: 486, rx: 140, ry: 80, lashDir: 1 };

function isChaoSkinPixel(r, g, b) {
  return r > 195 && g > 130 && b > 85 && r - b > 45 && r - b < 155;
}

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
        if (src[idx + 3] < 200 || !isChaoSkinPixel(r0, g0, b0)) continue;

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
            if (!isChaoSkinPixel(r, g, b)) continue;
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
  return `
<svg width="1024" height="1024" viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <radialGradient id="softBlush" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#ff7a66" stop-opacity="0.16" />
      <stop offset="100%" stop-color="#ff7a66" stop-opacity="0" />
    </radialGradient>
  </defs>
  <ellipse cx="220" cy="615" rx="85" ry="44" fill="url(#softBlush)" />
  <ellipse cx="770" cy="615" rx="85" ry="44" fill="url(#softBlush)" />
  <circle cx="262" cy="468" r="12" fill="#ffffff" opacity="0.90" />
  <circle cx="688" cy="468" r="12" fill="#ffffff" opacity="0.90" />
</svg>`;
}

function buildSkinCoverSvg() {
  return `
<svg width="1024" height="1024" viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="skinGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#f2a068" />
      <stop offset="50%" stop-color="#f6ab75" />
      <stop offset="100%" stop-color="#f7ae7a" />
    </linearGradient>
    <filter id="softEdge" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="11" />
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
    const x0 = e.cx - 88;
    const x1 = e.cx + 88;
    const y0 = e.cy - 2;
    const yCtrl = e.cy + 42;
    return `
      <path d="M ${x0} ${y0} Q ${e.cx} ${yCtrl} ${x1} ${y0}"
            fill="none" stroke="#2b1b15" stroke-width="18" stroke-linecap="round"/>
      <path d="M ${e.cx - 34} ${e.cy + 26} Q ${e.cx} ${e.cy + 34} ${e.cx + 34} ${e.cy + 26}"
            fill="none" stroke="#c8744c" stroke-width="5" stroke-linecap="round" opacity="0.45"/>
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
    const x0 = e.cx - 86;
    const x1 = e.cx + 86;
    const y0 = e.cy + 18;
    const yCtrl = e.cy - 52;
    return `
      <path d="M ${x0} ${y0} Q ${e.cx} ${yCtrl} ${x1} ${y0}"
            fill="none" stroke="#2b1b15" stroke-width="20" stroke-linecap="round"/>
    `;
  };
  return `
<svg width="1024" height="1024" viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <radialGradient id="blush" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#ff6b6b" stop-opacity="0.45" />
      <stop offset="65%" stop-color="#ff8577" stop-opacity="0.20" />
      <stop offset="100%" stop-color="#ff8577" stop-opacity="0" />
    </radialGradient>
  </defs>
  <ellipse cx="220" cy="615" rx="96" ry="50" fill="url(#blush)" />
  <ellipse cx="770" cy="615" rx="96" ry="50" fill="url(#blush)" />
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
    <path d="${starPath(284, 488, 36, 9)}" fill="#fff8d6" />
    <path d="${starPath(320, 524, 15, 4)}" fill="#ffd166" />
    <path d="${starPath(708, 488, 36, 9)}" fill="#fff8d6" />
    <path d="${starPath(744, 524, 15, 4)}" fill="#ffd166" />
  </g>
</svg>`;
}

async function main() {
  if (!fs.existsSync(INPUT_RAW)) {
    throw new Error(`Missing baked Chao face raw PNG: ${INPUT_RAW}`);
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

  await cleanBase
    .clone()
    .composite([{ input: Buffer.from(buildNormalEnhanceSvg()), blend: 'over' }])
    .jpeg({ quality: 92, mozjpeg: true })
    .toFile(path.join(OUT_DIR, 'chao_face_normal.jpg'));

  const skinCover = Buffer.from(buildSkinCoverSvg());
  await cleanBase
    .clone()
    .composite([
      { input: skinCover, blend: 'over' },
      { input: Buffer.from(buildBlinkEyesSvg()), blend: 'over' },
    ])
    .jpeg({ quality: 92, mozjpeg: true })
    .toFile(path.join(OUT_DIR, 'chao_face_blink.jpg'));

  await cleanBase
    .clone()
    .composite([
      { input: skinCover, blend: 'over' },
      { input: Buffer.from(buildHappyEyesSvg()), blend: 'over' },
    ])
    .jpeg({ quality: 92, mozjpeg: true })
    .toFile(path.join(OUT_DIR, 'chao_face_happy.jpg'));

  await cleanBase
    .clone()
    .composite([{ input: Buffer.from(buildHuntStarsSvg()), blend: 'over' }])
    .jpeg({ quality: 92, mozjpeg: true })
    .toFile(path.join(OUT_DIR, 'chao_face_hunt.jpg'));

  console.log('Generated 4 Chaochao anime-refined face textures in', OUT_DIR);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
