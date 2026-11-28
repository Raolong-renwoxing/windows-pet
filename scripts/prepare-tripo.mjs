import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const INPUT_GLB = path.join(ROOT, 'assets', 'source-models', 'jing-real-new.glb');
const OUTPUT_CLEAN_GLB = path.join(ROOT, 'assets', 'tripo_girl_clean.glb');

function getTriangleCount(prim) {
  const idx = prim.getIndices();
  if (idx) return idx.getCount() / 3;
  const pos = prim.getAttribute('POSITION');
  return pos ? pos.getCount() / 3 : 0;
}

async function optimizeTextures(document) {
  const mats = document.getRoot().listMaterials();
  const roles = new Map();

  for (const mat of mats) {
    mat.setRoughnessFactor(1.0);
    mat.setMetallicFactor(0.0);
    mat.setDoubleSided(true);
    const baseTex = mat.getBaseColorTexture();
    const mrTex = mat.getMetallicRoughnessTexture();
    const normTex = mat.getNormalTexture();
    if (baseTex) roles.set(baseTex, 'base');
    if (mrTex) roles.set(mrTex, 'mr');
    if (normTex) roles.set(normTex, 'normal');
  }

  for (const tex of document.getRoot().listTextures()) {
    const raw = tex.getImage();
    const role = roles.get(tex);
    if (!raw || !role) continue;
    const meta = await sharp(raw).metadata();

    let out;
    let targetMime;
    if (role === 'base') {
      out = await sharp(raw)
        .resize(2048, 2048, { fit: 'inside', withoutEnlargement: true })
        .modulate({ brightness: 1.01, saturation: 1.05 })
        .sharpen({ sigma: 0.55, m1: 0.3, m2: 0.8 })
        .jpeg({ quality: 92, mozjpeg: true })
        .toBuffer();
      targetMime = 'image/jpeg';
    } else if (role === 'mr') {
      out = await sharp(raw)
        .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
        .png({ compressionLevel: 9 })
        .toBuffer();
      targetMime = 'image/png';
    } else {
      // Preserve lossless PNG for normal maps to avoid tangent-space compression blocks
      out = await sharp(raw)
        .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
        .png({ compressionLevel: 9 })
        .toBuffer();
      targetMime = 'image/png';
    }

    tex.setImage(new Uint8Array(out));
    tex.setMimeType(targetMime);
    console.log(
      `Texture [${role}]: ${meta.width}x${meta.height} -> ${(raw.byteLength / 1048576).toFixed(2)}MB -> ${(out.byteLength / 1024).toFixed(1)}KB (${targetMime})`
    );
  }
}

async function main() {
  if (!fs.existsSync(INPUT_GLB)) {
    throw new Error(`Missing source Jingjing realistic GLB: ${INPUT_GLB}`);
  }

  const io = new NodeIO();
  const document = await io.read(INPUT_GLB);

  // Strip embedded Tripo animations so character starts cleanly in rest pose
  const anims = document.getRoot().listAnimations();
  for (const a of anims) {
    a.dispose();
  }

  const mesh = document.getRoot().listMeshes()[0];
  const prim = mesh.listPrimitives()[0];
  const skin = document.getRoot().listSkins()[0];

  console.log('Before optimization:', {
    verts: prim.getAttribute('POSITION').getCount(),
    tris: getTriangleCount(prim),
    joints: skin ? skin.listJoints().length : 0,
    strippedAnims: anims.length,
    fileMB: (fs.statSync(INPUT_GLB).size / 1048576).toFixed(2),
  });

  await optimizeTextures(document);

  fs.mkdirSync(path.dirname(OUTPUT_CLEAN_GLB), { recursive: true });
  await io.write(OUTPUT_CLEAN_GLB, document);
  console.log(`Written clean realistic Jingjing GLB: ${OUTPUT_CLEAN_GLB} (${(fs.statSync(OUTPUT_CLEAN_GLB).size / 1048576).toFixed(2)} MB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
