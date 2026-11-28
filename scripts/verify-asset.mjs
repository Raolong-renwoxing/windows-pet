import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const JINGJING_PATH = path.join(ROOT, 'web', 'public', 'models', 'jingjing.glb');
const CHAO_PATH = path.join(ROOT, 'web', 'public', 'models', 'chaochao.glb');
const CHAO_REAL_PATH = path.join(ROOT, 'web', 'public', 'models', 'chao_real.glb');
const TRIPO_PATH = path.join(ROOT, 'web', 'public', 'models', 'tripo_girl.glb');
const TEXTURES_DIR = path.join(ROOT, 'web', 'public', 'textures');

async function verifyCommonSkinMeshTextures(doc, opts) {
  const root = doc.getRoot();
  const skins = root.listSkins();
  assert.equal(skins.length, 1, `${opts.label}: Expected 1 skin, got ${skins.length}`);
  const jointNames = skins[0].listJoints().map((j) => j.getName());
  assert(jointNames.length >= opts.minJoints, `${opts.label}: Expected >= ${opts.minJoints} joints, got ${jointNames.length}`);

  const allNodeNames = new Set(root.listNodes().map((n) => n.getName()));
  for (const required of opts.requiredNodes) {
    assert(allNodeNames.has(required), `${opts.label}: Missing node ${required}`);
  }

  const matNames = root.listMaterials().map((m) => m.getName());
  for (const reqMat of opts.requiredMaterials) {
    assert(matNames.includes(reqMat), `${opts.label}: Missing material ${reqMat} (got: ${matNames.join(',')})`);
  }

  const meshes = root.listMeshes();
  assert.equal(meshes.length, 1, `${opts.label}: Expected 1 mesh`);

  let totalTris = 0;
  let totalVerts = 0;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const prim of meshes[0].listPrimitives()) {
    const idx = prim.getIndices();
    const pos = prim.getAttribute('POSITION');
    totalTris += idx ? idx.getCount() / 3 : pos.getCount() / 3;
    totalVerts += pos.getCount();

    const posArr = pos.getArray();
    const weights = prim.getAttribute('WEIGHTS_0').getArray();
    const joints = prim.getAttribute('JOINTS_0').getArray();
    const vCount = pos.getCount();
    for (let i = 0; i < vCount; i++) {
      const y = posArr[i * 3 + 1];
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      const wSum = weights[i * 4] + weights[i * 4 + 1] + weights[i * 4 + 2] + weights[i * 4 + 3];
      assert(Math.abs(wSum - 1.0) < 1e-3, `${opts.label}: Vertex ${i} unnormalized weight sum ${wSum}`);
      for (let k = 0; k < 4; k++) {
        assert(joints[i * 4 + k] < jointNames.length, `${opts.label}: Invalid joint index`);
      }
    }
  }
  assert(totalTris >= 35000 && totalTris <= 95000, `${opts.label}: Triangle count out of target range: ${totalTris}`);

  if (opts.expectBoundsY) {
    assert(minY >= -0.02 && minY <= 0.02, `${opts.label}: minY out of ground range: ${minY}`);
    assert(maxY >= opts.expectBoundsY[0] && maxY <= opts.expectBoundsY[1], `${opts.label}: maxY out of range: ${maxY}`);
  }

  for (const tex of root.listTextures()) {
    const img = tex.getImage();
    assert(img, `${opts.label}: Texture image missing`);
    const meta = await sharp(img).metadata();
    assert((meta.width || 0) <= 2048 && (meta.height || 0) <= 2048, `${opts.label}: Texture too large: ${meta.width}x${meta.height}`);
  }

  return { totalTris, totalVerts, jointCount: jointNames.length, matNames, minY, maxY };
}

async function main() {
  const io = new NodeIO();

  // 1. Verify Jingjing model & expression textures
  assert(fs.existsSync(JINGJING_PATH), `Model not found: ${JINGJING_PATH}`);
  const jBytes = fs.statSync(JINGJING_PATH).size;
  assert(jBytes < 6.5 * 1024 * 1024, `Jingjing too large: ${(jBytes / 1048576).toFixed(2)} MB`);
  const jDoc = await io.read(JINGJING_PATH);
  const jStats = await verifyCommonSkinMeshTextures(jDoc, {
    label: 'jingjing.glb',
    minJoints: 20,
    requiredNodes: ['Head', 'HandL', 'FingersL', 'CapeC', 'CapeL', 'CapeR', 'HairL', 'HairR'],
    requiredMaterials: ['JingjingFace'],
  });
  for (const fname of ['face_normal.jpg', 'face_blink.jpg', 'face_happy.jpg', 'face_hunt.jpg']) {
    const p = path.join(TEXTURES_DIR, fname);
    assert(fs.existsSync(p), `Missing expression texture: ${p}`);
  }
  console.log(
    `verify-asset [jingjing] PASSED: ${(jBytes / 1048576).toFixed(2)} MB, ${jStats.totalTris} tris, ${jStats.totalVerts} verts, ${jStats.jointCount} joints, mats=[${jStats.matNames.join(',')}]`
  );

  // 2. Verify Chaochao model & expression textures
  assert(fs.existsSync(CHAO_PATH), `Model not found: ${CHAO_PATH}`);
  const cBytes = fs.statSync(CHAO_PATH).size;
  assert(cBytes < 6.5 * 1024 * 1024, `chaochao.glb too large: ${(cBytes / 1048576).toFixed(2)} MB`);
  const cDoc = await io.read(CHAO_PATH);
  const cStats = await verifyCommonSkinMeshTextures(cDoc, {
    label: 'chaochao.glb',
    minJoints: 30,
    requiredNodes: [
      'Hip', 'Spine01', 'Spine02', 'Head',
      'L_Clavicle', 'L_Upperarm', 'L_Forearm', 'L_Hand', 'L_HandTip',
      'R_Clavicle', 'R_Upperarm', 'R_Forearm', 'R_Hand', 'R_HandTip',
    ],
    requiredMaterials: ['ChaoFace'],
    expectBoundsY: [1.05, 1.22],
  });
  for (const fname of ['chao_face_normal.jpg', 'chao_face_blink.jpg', 'chao_face_happy.jpg', 'chao_face_hunt.jpg']) {
    const p = path.join(TEXTURES_DIR, fname);
    assert(fs.existsSync(p), `Missing Chao expression texture: ${p}`);
  }
  console.log(
    `verify-asset [chaochao] PASSED: ${(cBytes / 1048576).toFixed(2)} MB, ${cStats.totalTris} tris, ${cStats.totalVerts} verts, ${cStats.jointCount} joints, mats=[${cStats.matNames.join(',')}], y=[${cStats.minY.toFixed(3)},${cStats.maxY.toFixed(3)}]`
  );

  // 3. Verify Tripo Girl model
  assert(fs.existsSync(TRIPO_PATH), `Model not found: ${TRIPO_PATH}`);
  const tBytes = fs.statSync(TRIPO_PATH).size;
  assert(tBytes < 6.5 * 1024 * 1024, `tripo_girl.glb too large: ${(tBytes / 1048576).toFixed(2)} MB`);
  const tDoc = await io.read(TRIPO_PATH);
  const tStats = await verifyCommonSkinMeshTextures(tDoc, {
    label: 'tripo_girl.glb',
    minJoints: 30,
    requiredNodes: [
      'Hip', 'Spine01', 'Spine02', 'Head',
      'L_Clavicle', 'L_Upperarm', 'L_Forearm', 'L_Hand', 'L_HandTip',
      'R_Clavicle', 'R_Upperarm', 'R_Forearm', 'R_Hand', 'R_HandTip',
    ],
    requiredMaterials: ['TripoEyes', 'TripoLips', 'TripoSkin', 'TripoHair', 'TripoOutfit'],
    expectBoundsY: [1.05, 1.22],
  });
  console.log(
    `verify-asset [tripo_girl] PASSED: ${(tBytes / 1048576).toFixed(2)} MB, ${tStats.totalTris} tris, ${tStats.totalVerts} verts, ${tStats.jointCount} joints, mats=[${tStats.matNames.join(',')}], y=[${tStats.minY.toFixed(3)},${tStats.maxY.toFixed(3)}]`
  );

  // 4. Verify Realistic Chaochao model
  assert(fs.existsSync(CHAO_REAL_PATH), `Model not found: ${CHAO_REAL_PATH}`);
  const crBytes = fs.statSync(CHAO_REAL_PATH).size;
  assert(crBytes < 6.5 * 1024 * 1024, `chao_real.glb too large: ${(crBytes / 1048576).toFixed(2)} MB`);
  const crDoc = await io.read(CHAO_REAL_PATH);
  const crStats = await verifyCommonSkinMeshTextures(crDoc, {
    label: 'chao_real.glb',
    minJoints: 30,
    requiredNodes: [
      'Hip', 'Spine01', 'Spine02', 'Head',
      'L_Clavicle', 'L_Upperarm', 'L_Forearm', 'L_Hand', 'L_HandTip',
      'R_Clavicle', 'R_Upperarm', 'R_Forearm', 'R_Hand', 'R_HandTip',
    ],
    requiredMaterials: ['TripoEyes', 'TripoLips', 'TripoSkin', 'TripoHair', 'TripoOutfit'],
    expectBoundsY: [1.05, 1.22],
  });
  console.log(
    `verify-asset [chao_real] PASSED: ${(crBytes / 1048576).toFixed(2)} MB, ${crStats.totalTris} tris, ${crStats.totalVerts} verts, ${crStats.jointCount} joints, mats=[${crStats.matNames.join(',')}], y=[${crStats.minY.toFixed(3)},${crStats.maxY.toFixed(3)}]`
  );

  // 5. Verify extracted 3D preset animation pack
  const animDir = path.join(ROOT, 'web', 'public', 'animations');
  const animJsonPath = path.join(animDir, 'pet_clips.json');
  const animBinPath = path.join(animDir, 'pet_clips.bin');
  assert(fs.existsSync(animJsonPath), `Missing animation manifest: ${animJsonPath}`);
  assert(fs.existsSync(animBinPath), `Missing animation binary: ${animBinPath}`);
  const animBinBytes = fs.statSync(animBinPath).size;
  assert(animBinBytes > 100000 && animBinBytes < 2.0 * 1024 * 1024, `pet_clips.bin size out of bounds: ${animBinBytes}`);
  const manifest = JSON.parse(fs.readFileSync(animJsonPath, 'utf8'));
  const expectedClips = [
    'basketball_shot', 'crossover_dribble', 'dance_01', 'box_01', 'box_02', 'fire', 'dig', 'defeat_03',
    'clap', 'greet_02', 'dance_03', 'complain_02', 'frustrated_02', 'afraid', 'cry', 'freaky',
  ];
  for (const cid of expectedClips) {
    const clip = manifest.clips?.[cid];
    assert(clip, `Missing clip ${cid} in pet_clips.json`);
    assert(clip.byteOffset + clip.byteLength <= animBinBytes, `Clip ${cid} byte range exceeds bin length`);
    assert(clip.frameCount >= 2, `Clip ${cid} has too few frames: ${clip.frameCount}`);
  }
  console.log(
    `verify-asset [animations] PASSED: ${expectedClips.length} clips, ${(animBinBytes / 1024).toFixed(1)} KB, ${manifest.bones.length} bones`
  );
}

main().catch((err) => {
  console.error('verify-asset FAILED:', err);
  process.exit(1);
});
