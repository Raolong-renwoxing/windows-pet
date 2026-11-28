import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { prune } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const INPUT_GLB = path.join(ROOT, 'assets', 'source-models', '20261127224916_22c24036.glb');
const OUTPUT_CLEAN_GLB = path.join(ROOT, 'assets', 'jingjing_clean_tpose.glb');
const OUTPUT_RIGGED_GLB = path.join(ROOT, 'web', 'public', 'models', 'jingjing.glb');

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function ss(edge0, edge1, x) {
  if (edge1 === edge0) return x < edge0 ? 0 : 1;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function getTriangleCount(prim) {
  const idx = prim.getIndices();
  if (idx) return idx.getCount() / 3;
  const pos = prim.getAttribute('POSITION');
  return pos ? pos.getCount() / 3 : 0;
}

async function resizeTextures(document) {
  const mats = document.getRoot().listMaterials();
  const baseSet = new Set();

  for (const mat of mats) {
    const baseTex = mat.getBaseColorTexture();
    if (baseTex) baseSet.add(baseTex);
    // Strip noisy AI normal & metallic-roughness maps so anime cel-shading is silky clean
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
      .modulate({ brightness: 1.04, saturation: 1.14 })
      .linear(1.04, -5)
      .sharpen({ sigma: 0.65, m1: 0.5, m2: 1.0 })
      .jpeg({ quality: 92, mozjpeg: true })
      .toBuffer();
    tex.setImage(new Uint8Array(out));
    tex.setMimeType('image/jpeg');
    console.log(
      `Anime baseColor refined: ${meta.width}x${meta.height} -> 2048x2048, ` +
        `${(raw.byteLength / 1048576).toFixed(2)}MB -> ${(out.byteLength / 1024).toFixed(1)}KB`
    );
  }
}

function buildAutoRig(document, prim, meshNode) {
  const posAcc = prim.getAttribute('POSITION');
  const posArr = posAcc.getArray();
  const vCount = posAcc.getCount();

  // Compute bounding box & normalize center X = 0, ground minY = 0
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < vCount; i++) {
    const x = posArr[i * 3];
    const y = posArr[i * 3 + 1];
    const z = posArr[i * 3 + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const shiftX = -0.5 * (minX + maxX);
  const shiftY = -minY;
  for (let i = 0; i < vCount; i++) {
    posArr[i * 3] += shiftX;
    posArr[i * 3 + 1] += shiftY;
  }
  posAcc.setArray(posArr);

  // Probe pure outer forearm/hand vertices (|x| > 0.34, front slab) to get exact arm height & Z slab
  let armMinY = Infinity, armMaxY = -Infinity;
  let armMinZ = Infinity, armMaxZ = -Infinity;
  let armSumY = 0, armSumZ = 0, armSamples = 0;
  for (let i = 0; i < vCount; i++) {
    const x = posArr[i * 3];
    const y = posArr[i * 3 + 1];
    const z = posArr[i * 3 + 2];
    if (Math.abs(x) > 0.34 && z > -0.06 && y > 0.43 && y < 0.60) {
      if (y < armMinY) armMinY = y;
      if (y > armMaxY) armMaxY = y;
      if (z < armMinZ) armMinZ = z;
      if (z > armMaxZ) armMaxZ = z;
      armSumY += y;
      armSumZ += z;
      armSamples++;
    }
  }
  const armCenterY = armSamples ? armSumY / armSamples : 0.52;
  const armCenterZ = armSamples ? armSumZ / armSamples : 0.01;
  const armBackZ = Math.max(-0.085, armMinZ - 0.015);
  const height = maxY - minY;

  console.log('Probed geometry bounds:', {
    vCount,
    height: height.toFixed(4),
    armSamples,
    armY: [armMinY.toFixed(4), armMaxY.toFixed(4), armCenterY.toFixed(4)],
    armZ: [armMinZ.toFixed(4), armMaxZ.toFixed(4), armCenterZ.toFixed(4)],
    armBackZ: armBackZ.toFixed(4),
  });

  // 14-joint skeleton hierarchy (world coordinates)
  const jointSpecs = [
    { name: 'Root',      parent: -1, pos: [0, 0, 0] },                             // 0
    { name: 'Pelvis',    parent: 0,  pos: [0, 0.25, 0.01] },                       // 1
    { name: 'Spine',     parent: 1,  pos: [0, 0.40, 0.01] },                       // 2
    { name: 'Neck',      parent: 2,  pos: [0, 0.56, 0.02] },                       // 3
    { name: 'Head',      parent: 3,  pos: [0, 0.64, 0.03] },                       // 4
    { name: 'ShoulderL', parent: 2,  pos: [0.13, armCenterY, armCenterZ] },        // 5 (+X is character's left)
    { name: 'UpperArmL', parent: 5,  pos: [0.185, armCenterY, armCenterZ] },       // 6
    { name: 'ForearmL',  parent: 6,  pos: [0.30, armCenterY, armCenterZ] },        // 7
    { name: 'ShoulderR', parent: 2,  pos: [-0.13, armCenterY, armCenterZ] },       // 8 (-X is character's right)
    { name: 'UpperArmR', parent: 8,  pos: [-0.185, armCenterY, armCenterZ] },      // 9
    { name: 'ForearmR',  parent: 9,  pos: [-0.30, armCenterY, armCenterZ] },       // 10
    { name: 'Cape',      parent: 2,  pos: [0, 0.52, -0.14] },                      // 11
    { name: 'LegL',      parent: 1,  pos: [0.075, 0.23, 0.02] },                   // 12
    { name: 'LegR',      parent: 1,  pos: [-0.075, 0.23, 0.02] },                  // 13
  ];

  const jointNodes = jointSpecs.map((spec) => document.createNode(spec.name));
  jointSpecs.forEach((spec, idx) => {
    const node = jointNodes[idx];
    if (spec.parent >= 0) {
      const pPos = jointSpecs[spec.parent].pos;
      node.setTranslation([
        spec.pos[0] - pPos[0],
        spec.pos[1] - pPos[1],
        spec.pos[2] - pPos[2],
      ]);
      jointNodes[spec.parent].addChild(node);
    } else {
      node.setTranslation(spec.pos);
    }
  });

  const scene = document.getRoot().getDefaultScene() || document.getRoot().listScenes()[0];
  scene.addChild(jointNodes[0]);

  const buffer = document.getRoot().listBuffers()[0] || document.createBuffer();
  const ibmArray = new Float32Array(jointSpecs.length * 16);
  for (let j = 0; j < jointSpecs.length; j++) {
    const [wx, wy, wz] = jointSpecs[j].pos;
    const base = j * 16;
    ibmArray[base + 0] = 1;
    ibmArray[base + 5] = 1;
    ibmArray[base + 10] = 1;
    ibmArray[base + 15] = 1;
    ibmArray[base + 12] = -wx;
    ibmArray[base + 13] = -wy;
    ibmArray[base + 14] = -wz;
  }
  const ibmAccessor = document.createAccessor('InverseBindMatrices')
    .setType('MAT4')
    .setArray(ibmArray)
    .setBuffer(buffer);

  const skin = document.createSkin('JingjingSkin')
    .setSkeleton(jointNodes[0])
    .setInverseBindMatrices(ibmAccessor);
  for (const jn of jointNodes) {
    skin.addJoint(jn);
  }

  // Per-vertex skinning weights
  const jointsOut = new Uint8Array(vCount * 4);
  const weightsOut = new Float32Array(vCount * 4);
  const rawW = new Float32Array(14);

  const headStart = Math.max(0.55, armMaxY);
  const headFull = Math.max(0.62, armMaxY + 0.06);

  for (let i = 0; i < vCount; i++) {
    rawW.fill(0);
    const x = posArr[i * 3];
    const y = posArr[i * 3 + 1];
    const z = posArr[i * 3 + 2];
    const ax = Math.abs(x);

    const isRearLower = z < armBackZ && y < Math.max(0.57, armMaxY + 0.02);

    if (isRearLower) {
      // Strict rear cape & wavy back-hair protection: zero arm weights!
      const rearHair = ss(0.42, 0.58, y);
      const capeMask = 1 - ss(0.46, 0.55, y);
      const neckFollow = ss(0.46, 0.57, y) * (1 - ss(0.56, 0.62, y));
      rawW[11] = capeMask * 0.85 + (1 - rearHair) * 0.15; // Cape
      rawW[4] = rearHair * 0.42;                          // Head gentle follow for back hair
      rawW[2] = 0.25 + neckFollow * 0.45;                 // Spine anchor
    } else {
      // 1. Arm chain (only front-side slab outside torso)
      let armMask = 0;
      if (z >= armBackZ && ax > 0.13) {
        const yEnv = ss(armMinY - 0.04, armMinY + 0.015, y) * (1 - ss(armMaxY - 0.01, armMaxY + 0.035, y));
        const zEnv = ss(armBackZ, armBackZ + 0.035, z);
        armMask = ss(0.13, 0.195, ax) * yEnv * zEnv;
      }

      if (armMask > 0.0001) {
        const shIdx = x >= 0 ? 5 : 8;
        const uaIdx = x >= 0 ? 6 : 9;
        const faIdx = x >= 0 ? 7 : 10;

        const wForearm = ss(0.28, 0.36, ax);
        const wUpper = ss(0.16, 0.22, ax) * (1 - wForearm);
        const wShoulder = Math.max(0, 1 - wUpper - wForearm);

        rawW[shIdx] = armMask * wShoulder;
        rawW[uaIdx] = armMask * wUpper;
        rawW[faIdx] = armMask * wForearm;
      }

      const rem = Math.max(0, 1 - armMask);
      if (rem > 0.0001) {
        // 2. Head & Neck
        const headMask = ss(headStart, headFull, y);
        const neckBell = Math.exp(-Math.pow((y - 0.565) / 0.045, 2)) * 0.45;
        const headAndNeck = Math.min(1, headMask + neckBell * (1 - headMask));
        rawW[4] = rem * headMask;
        rawW[3] = rem * (headAndNeck - headMask);

        const bodyRem = rem * (1 - headAndNeck);
        if (bodyRem > 0.0001) {
          // 3. Legs vs Torso (Pelvis + Spine)
          const legMask = z >= -0.08 ? 1 - ss(0.19, 0.265, y) : 0;
          if (legMask > 0.0001) {
            const leftFactor = ss(-0.025, 0.025, x);
            rawW[12] = bodyRem * legMask * leftFactor;
            rawW[13] = bodyRem * legMask * (1 - leftFactor);
          }

          const torsoRem = bodyRem * (1 - legMask);
          if (torsoRem > 0.0001) {
            const spineBlend = ss(0.27, 0.39, y);
            rawW[2] = torsoRem * spineBlend;
            rawW[1] = torsoRem * (1 - spineBlend);
          }
        }
      }
    }

    // Pick top 4 weights & normalize
    const top = [
      { j: 0, w: 0 },
      { j: 0, w: 0 },
      { j: 0, w: 0 },
      { j: 0, w: 0 },
    ];
    for (let j = 0; j < 14; j++) {
      const w = rawW[j];
      if (w <= top[3].w) continue;
      top[3] = { j, w };
      for (let k = 3; k > 0 && top[k].w > top[k - 1].w; k--) {
        const tmp = top[k - 1];
        top[k - 1] = top[k];
        top[k] = tmp;
      }
    }
    const sum = top[0].w + top[1].w + top[2].w + top[3].w;
    if (sum <= 1e-6) {
      jointsOut[i * 4] = 2;
      weightsOut[i * 4] = 1;
    } else {
      const inv = 1 / sum;
      for (let k = 0; k < 4; k++) {
        jointsOut[i * 4 + k] = top[k].j;
        weightsOut[i * 4 + k] = top[k].w * inv;
      }
    }
  }

  const jointsAcc = document.createAccessor('JOINTS_0')
    .setType('VEC4')
    .setArray(jointsOut)
    .setBuffer(buffer);
  const weightsAcc = document.createAccessor('WEIGHTS_0')
    .setType('VEC4')
    .setArray(weightsOut)
    .setBuffer(buffer);

  prim.setAttribute('JOINTS_0', jointsAcc);
  prim.setAttribute('WEIGHTS_0', weightsAcc);

  meshNode.setName('JingjingMesh');
  meshNode.setTranslation([0, 0, 0]);
  meshNode.setRotation([0, 0, 0, 1]);
  meshNode.setScale([1, 1, 1]);
  meshNode.setSkin(skin);
}

async function main() {
  if (!fs.existsSync(INPUT_GLB)) {
    throw new Error(`Missing source GLB: ${INPUT_GLB}`);
  }
  await MeshoptSimplifier.ready;
  const io = new NodeIO();
  const document = await io.read(INPUT_GLB);

  const mesh = document.getRoot().listMeshes()[0];
  const prim = mesh.listPrimitives()[0];
  const meshNode = document.getRoot().listNodes().find((n) => n.getMesh() === mesh);

  const rawIndices = prim.getIndices().getArray();
  const rawPos = prim.getAttribute('POSITION').getArray();
  const rawNorm = prim.getAttribute('NORMAL').getArray();
  const rawUv = prim.getAttribute('TEXCOORD_0').getArray();
  const rawVCount = rawPos.length / 3;

  console.log('Before optimization:', {
    verts: rawVCount,
    tris: getTriangleCount(prim),
    fileMB: (fs.statSync(INPUT_GLB).size / 1048576).toFixed(2),
  });

  // Pack NORMAL(3) + TEXCOORD_0(2) so meshoptimizer protects UV seams & normal creases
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
  }

  const finalIdx = uniqueVerts <= 65535 ? new Uint16Array(newIdx32) : newIdx32;
  const buffer = document.getRoot().listBuffers()[0] || document.createBuffer();
  prim.setIndices(document.createAccessor('Indices').setType('SCALAR').setArray(finalIdx).setBuffer(buffer));
  prim.setAttribute('POSITION', document.createAccessor('POSITION').setType('VEC3').setArray(compPos).setBuffer(buffer));
  prim.setAttribute('NORMAL', document.createAccessor('NORMAL').setType('VEC3').setArray(compNorm).setBuffer(buffer));
  prim.setAttribute('TEXCOORD_0', document.createAccessor('TEXCOORD_0').setType('VEC2').setArray(compUv).setBuffer(buffer));

  await document.transform(prune());

  const tris = getTriangleCount(prim);
  console.log('After UV-preserving simplification:', {
    verts: uniqueVerts,
    tris,
    simplifyErr: simplifyErr.toFixed(5),
  });

  await resizeTextures(document);

  // Normalize X center = 0, ground minY = 0 on clean unrigged mesh before Blender refinement
  const finalPosAcc = prim.getAttribute('POSITION');
  const finalPos = finalPosAcc.getArray();
  const fvCount = finalPosAcc.getCount();
  let minX = Infinity, maxX = -Infinity, minY = Infinity;
  for (let i = 0; i < fvCount; i++) {
    const x = finalPos[i * 3];
    const y = finalPos[i * 3 + 1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
  }
  const shiftX = -0.5 * (minX + maxX);
  const shiftY = -minY;
  for (let i = 0; i < fvCount; i++) {
    finalPos[i * 3] += shiftX;
    finalPos[i * 3 + 1] += shiftY;
  }
  finalPosAcc.setArray(finalPos);

  const useLegacyRig = process.argv.includes('--legacy-rig');
  if (useLegacyRig) {
    buildAutoRig(document, prim, meshNode);
    fs.mkdirSync(path.dirname(OUTPUT_RIGGED_GLB), { recursive: true });
    await io.write(OUTPUT_RIGGED_GLB, document);
    console.log(`Written legacy rigged ${OUTPUT_RIGGED_GLB} (${(fs.statSync(OUTPUT_RIGGED_GLB).size / 1048576).toFixed(2)} MB)`);
  } else {
    meshNode.setName('JingjingMesh');
    meshNode.setTranslation([0, 0, 0]);
    meshNode.setRotation([0, 0, 0, 1]);
    meshNode.setScale([1, 1, 1]);
    fs.mkdirSync(path.dirname(OUTPUT_CLEAN_GLB), { recursive: true });
    await io.write(OUTPUT_CLEAN_GLB, document);
    console.log(`Written clean unrigged T-pose ${OUTPUT_CLEAN_GLB} (${(fs.statSync(OUTPUT_CLEAN_GLB).size / 1048576).toFixed(2)} MB)`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
