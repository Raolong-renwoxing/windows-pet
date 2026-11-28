import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const INPUT_GLB = path.join(ROOT, 'assets', 'source-models', 'chao-q.glb');
const OUTPUT_CLEAN_GLB = path.join(ROOT, 'assets', 'chao_clean_apose.glb');

function getTriangleCount(prim) {
  const idx = prim.getIndices();
  if (idx) return idx.getCount() / 3;
  const pos = prim.getAttribute('POSITION');
  return pos ? pos.getCount() / 3 : 0;
}

async function refineAnimeTextures(document) {
  const mats = document.getRoot().listMaterials();
  const baseSet = new Set();

  for (const mat of mats) {
    const baseTex = mat.getBaseColorTexture();
    if (baseTex) baseSet.add(baseTex);
    // Strip noisy AI normal & metallic-roughness maps for crisp anime cel-shading
    mat.setNormalTexture(null);
    mat.setMetallicRoughnessTexture(null);
    mat.setRoughnessFactor(0.88);
    mat.setMetallicFactor(0.0);
    mat.setDoubleSided(true);
  }

  for (const tex of document.getRoot().listTextures()) {
    const raw = tex.getImage();
    if (!raw || !baseSet.has(tex)) continue;
    const meta = await sharp(raw).metadata();
    const out = await sharp(raw)
      .resize(2048, 2048, { fit: 'inside', withoutEnlargement: true })
      .median(3)
      .modulate({ brightness: 1.04, saturation: 1.02 })
      .sharpen({ sigma: 0.6, m1: 0.4, m2: 0.9 })
      .jpeg({ quality: 92, mozjpeg: true })
      .toBuffer();
    tex.setImage(new Uint8Array(out));
    tex.setMimeType('image/jpeg');
    console.log(
      `Chao anime baseColor refined: ${meta.width}x${meta.height} -> 2048x2048, ` +
        `${(raw.byteLength / 1048576).toFixed(2)}MB -> ${(out.byteLength / 1024).toFixed(1)}KB`
    );
  }
}

async function main() {
  if (!fs.existsSync(INPUT_GLB)) {
    throw new Error(`Missing source Chao GLB: ${INPUT_GLB}`);
  }

  await MeshoptSimplifier.ready;
  const io = new NodeIO();
  const document = await io.read(INPUT_GLB);

  // Strip embedded Tripo combat/dance animations so Chaochao exports in pure rest A-pose
  const anims = document.getRoot().listAnimations();
  for (const a of anims) {
    a.dispose();
  }

  const mesh = document.getRoot().listMeshes()[0];
  const prim = mesh.listPrimitives()[0];
  const skin = document.getRoot().listSkins()[0];

  const rawIdxAcc = prim.getIndices();
  const rawPosAcc = prim.getAttribute('POSITION');
  const rawNormAcc = prim.getAttribute('NORMAL');
  const rawUvAcc = prim.getAttribute('TEXCOORD_0');
  const rawJointsAcc = prim.getAttribute('JOINTS_0');
  const rawWeightsAcc = prim.getAttribute('WEIGHTS_0');

  if (!rawIdxAcc || !rawPosAcc || !rawNormAcc || !rawUvAcc || !rawJointsAcc || !rawWeightsAcc) {
    throw new Error('Source Chao GLB missing required attributes');
  }

  const rawIndices = rawIdxAcc.getArray();
  const rawPos = rawPosAcc.getArray();
  const rawNorm = rawNormAcc.getArray();
  const rawUv = rawUvAcc.getArray();
  const rawJoints = rawJointsAcc.getArray();
  const rawWeights = rawWeightsAcc.getArray();
  const rawVCount = rawPos.length / 3;

  console.log('Before optimization:', {
    verts: rawVCount,
    tris: getTriangleCount(prim),
    joints: skin ? skin.listJoints().length : 0,
    strippedAnims: anims.length,
    fileMB: (fs.statSync(INPUT_GLB).size / 1048576).toFixed(2),
  });

  // Protect UV seams & normal creases during simplification
  const attrs = new Float32Array(rawVCount * 5);
  for (let i = 0; i < rawVCount; i++) {
    attrs[i * 5 + 0] = rawNorm[i * 3 + 0];
    attrs[i * 5 + 1] = rawNorm[i * 3 + 1];
    attrs[i * 5 + 2] = rawNorm[i * 3 + 2];
    attrs[i * 5 + 3] = rawUv[i * 2 + 0];
    attrs[i * 5 + 4] = rawUv[i * 2 + 1];
  }

  const targetIdxCount = 60000 * 3;
  const [newIdx32, simplifyErr] = MeshoptSimplifier.simplifyWithAttributes(
    rawIndices,
    rawPos,
    3,
    attrs,
    5,
    [0.6, 0.6, 0.6, 8.0, 8.0],
    null,
    targetIdxCount,
    0.02,
    ['LockBorder']
  );

  const [remap, uniqueVerts] = MeshoptSimplifier.compactMesh(newIdx32);

  const compPos = new Float32Array(uniqueVerts * 3);
  const compNorm = new Float32Array(uniqueVerts * 3);
  const compUv = new Float32Array(uniqueVerts * 2);
  const compJoints = new Uint8Array(uniqueVerts * 4);
  const compWeights = new Float32Array(uniqueVerts * 4);

  for (let oldV = 0; oldV < rawVCount; oldV++) {
    const newV = remap[oldV];
    if (newV === 0xffffffff || newV >= uniqueVerts) continue;

    compPos[newV * 3 + 0] = rawPos[oldV * 3 + 0];
    compPos[newV * 3 + 1] = rawPos[oldV * 3 + 1];
    compPos[newV * 3 + 2] = rawPos[oldV * 3 + 2];

    compNorm[newV * 3 + 0] = rawNorm[oldV * 3 + 0];
    compNorm[newV * 3 + 1] = rawNorm[oldV * 3 + 1];
    compNorm[newV * 3 + 2] = rawNorm[oldV * 3 + 2];

    compUv[newV * 2 + 0] = rawUv[oldV * 2 + 0];
    compUv[newV * 2 + 1] = rawUv[oldV * 2 + 1];

    let wSum = 0;
    for (let k = 0; k < 4; k++) {
      compJoints[newV * 4 + k] = rawJoints[oldV * 4 + k];
      const w = rawWeights[oldV * 4 + k];
      compWeights[newV * 4 + k] = w;
      wSum += w;
    }
    if (wSum > 1e-6) {
      const inv = 1 / wSum;
      for (let k = 0; k < 4; k++) {
        compWeights[newV * 4 + k] *= inv;
      }
    } else {
      compJoints[newV * 4 + 0] = 22; // Spine02 fallback
      compWeights[newV * 4 + 0] = 1;
    }
  }

  const finalIdx = uniqueVerts <= 65535 ? new Uint16Array(newIdx32) : newIdx32;
  const buffer = document.getRoot().listBuffers()[0] || document.createBuffer();

  prim.setIndices(document.createAccessor('Indices').setType('SCALAR').setArray(finalIdx).setBuffer(buffer));
  prim.setAttribute('POSITION', document.createAccessor('POSITION').setType('VEC3').setArray(compPos).setBuffer(buffer));
  prim.setAttribute('NORMAL', document.createAccessor('NORMAL').setType('VEC3').setArray(compNorm).setBuffer(buffer));
  prim.setAttribute('TEXCOORD_0', document.createAccessor('TEXCOORD_0').setType('VEC2').setArray(compUv).setBuffer(buffer));
  prim.setAttribute('JOINTS_0', document.createAccessor('JOINTS_0').setType('VEC4').setArray(compJoints).setBuffer(buffer));
  prim.setAttribute('WEIGHTS_0', document.createAccessor('WEIGHTS_0').setType('VEC4').setArray(compWeights).setBuffer(buffer));

  // Dispose only replaced accessors (never prune() non-weighted control parent bones)
  for (const oldAcc of [rawIdxAcc, rawPosAcc, rawNormAcc, rawUvAcc, rawJointsAcc, rawWeightsAcc]) {
    oldAcc.dispose();
  }

  await refineAnimeTextures(document);

  console.log('After UV+Skin simplification:', {
    verts: uniqueVerts,
    tris: getTriangleCount(prim),
    joints: skin ? skin.listJoints().length : 0,
    simplifyErr: simplifyErr.toFixed(5),
  });

  fs.mkdirSync(path.dirname(OUTPUT_CLEAN_GLB), { recursive: true });
  await io.write(OUTPUT_CLEAN_GLB, document);
  console.log(`Written clean Chao A-pose GLB: ${OUTPUT_CLEAN_GLB} (${(fs.statSync(OUTPUT_CLEAN_GLB).size / 1048576).toFixed(2)} MB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
