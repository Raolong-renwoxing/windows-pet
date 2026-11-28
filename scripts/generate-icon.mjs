import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const INPUT_PNG = path.join(ROOT, 'assets', 'source-models', 'jingjing-chaochao-multiview-v2', 'jingjing-front.png');
const OUTPUT_ICO = path.join(ROOT, 'host', 'assets', 'jingjing.ico');

function packIco(images) {
  const count = images.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type = 1 (icon)
  header.writeUInt16LE(count, 4);

  const entries = [];
  let offset = 6 + count * 16;
  for (const { size, png } of images) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += png.length;
  }
  return Buffer.concat([header, ...entries, ...images.map((i) => i.png)]);
}

async function main() {
  if (!fs.existsSync(INPUT_PNG)) {
    throw new Error(`Missing source icon PNG: ${INPUT_PNG}`);
  }
  const meta = await sharp(INPUT_PNG).metadata();
  const w = meta.width || 1024;
  const h = meta.height || 1024;
  // Focus square crop on Jingjing's adorable face & hairband
  const side = Math.round(Math.min(w, h) * 0.72);
  const left = Math.max(0, Math.round((w - side) * 0.52));
  const top = Math.max(0, Math.round(h * 0.04));

  const baseSquare = await sharp(INPUT_PNG)
    .extract({ left, top, width: Math.min(side, w - left), height: Math.min(side, h - top) })
    .resize(256, 256, { fit: 'cover' })
    .ensureAlpha()
    .toBuffer();

  // Circular badge mask so tray & taskbar icon looks crisp on light and dark themes
  const maskSvg = Buffer.from(
    '<svg width="256" height="256" viewBox="0 0 256 256" xmlns="http://www.w3.org/2000/svg">' +
      '<circle cx="128" cy="128" r="124" fill="white"/>' +
      '</svg>'
  );
  const masked256 = await sharp(baseSquare)
    .composite([{ input: maskSvg, blend: 'dest-in' }])
    .png()
    .toBuffer();

  const sizes = [16, 32, 48, 256];
  const images = [];
  for (const size of sizes) {
    const png =
      size === 256
        ? masked256
        : await sharp(masked256).resize(size, size, { kernel: 'lanczos3' }).png().toBuffer();
    images.push({ size, png });
  }

  const icoBuffer = packIco(images);
  fs.mkdirSync(path.dirname(OUTPUT_ICO), { recursive: true });
  fs.writeFileSync(OUTPUT_ICO, icoBuffer);
  console.log(`Generated icon ${OUTPUT_ICO} (${(icoBuffer.length / 1024).toFixed(1)} KB, sizes: ${sizes.join(',')})`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
