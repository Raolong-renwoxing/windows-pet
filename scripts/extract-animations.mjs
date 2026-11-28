import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import * as THREE from 'three';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'web', 'public', 'animations');
const OUT_JSON = path.join(OUT_DIR, 'pet_clips.json');
const OUT_BIN = path.join(OUT_DIR, 'pet_clips.bin');

const FPS = 20;

const CLIP_TRIM = {
  greet_02: { start: 2.35, end: 4.55 },
};

const BONES = [
  'Root',
  'Hip',
  'Pelvis',
  'L_Thigh',
  'L_Calf',
  'L_Foot',
  'L_ToeBase',
  'L_CalfTwist01',
  'L_CalfTwist02',
  'L_ThighTwist01',
  'L_ThighTwist02',
  'R_Thigh',
  'R_ThighTwist01',
  'R_ThighTwist02',
  'R_Calf',
  'R_Foot',
  'R_ToeBase',
  'R_CalfTwist01',
  'R_CalfTwist02',
  'Waist',
  'Spine01',
  'Spine02',
  'NeckTwist01',
  'NeckTwist02',
  'Head',
  'L_Clavicle',
  'L_Upperarm',
  'L_Forearm',
  'L_ForearmTwist01',
  'L_ForearmTwist02',
  'L_Hand',
  'L_UpperarmTwist01',
  'L_UpperarmTwist02',
  'R_Clavicle',
  'R_Upperarm',
  'R_UpperarmTwist01',
  'R_UpperarmTwist02',
  'R_Forearm',
  'R_ForearmTwist01',
  'R_ForearmTwist02',
  'R_Hand',
];

const BONE_INDEX = new Map(BONES.map((b, i) => [b, i]));
const Q_FACING_ROT_Y = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2);

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function sampleVec3(times, values, t, out) {
  const n = times.length;
  if (n === 0) return out.set(0, 0, 0);
  if (t <= times[0] || n === 1) {
    return out.set(values[0], values[1], values[2]);
  }
  if (t >= times[n - 1]) {
    const i = (n - 1) * 3;
    return out.set(values[i], values[i + 1], values[i + 2]);
  }
  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid;
  }
  const span = Math.max(1e-6, times[hi] - times[lo]);
  const alpha = clamp((t - times[lo]) / span, 0, 1);
  const i0 = lo * 3;
  const i1 = hi * 3;
  return out.set(
    values[i0] + (values[i1] - values[i0]) * alpha,
    values[i0 + 1] + (values[i1 + 1] - values[i0 + 1]) * alpha,
    values[i0 + 2] + (values[i1 + 2] - values[i0 + 2]) * alpha
  );
}

const _q0 = new THREE.Quaternion();
const _q1 = new THREE.Quaternion();

function sampleQuat(times, values, t, out) {
  const n = times.length;
  if (n === 0) return out.identity();
  if (t <= times[0] || n === 1) {
    return out.set(values[0], values[1], values[2], values[3]).normalize();
  }
  if (t >= times[n - 1]) {
    const i = (n - 1) * 4;
    return out.set(values[i], values[i + 1], values[i + 2], values[i + 3]).normalize();
  }
  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid;
  }
  const span = Math.max(1e-6, times[hi] - times[lo]);
  const alpha = clamp((t - times[lo]) / span, 0, 1);
  const i0 = lo * 4;
  const i1 = hi * 4;
  _q0.set(values[i0], values[i0 + 1], values[i0 + 2], values[i0 + 3]).normalize();
  _q1.set(values[i1], values[i1 + 1], values[i1 + 2], values[i1 + 3]).normalize();
  return out.copy(_q0).slerp(_q1, alpha).normalize();
}

function buildRestMeta(doc) {
  const root = doc.getRoot();
  const nodes = root.listNodes();
  const threeNodes = new Map();
  const byName = new Map();

  for (const n of nodes) {
    const o = new THREE.Object3D();
    o.name = n.getName();
    o.position.fromArray(n.getTranslation());
    o.quaternion.fromArray(n.getRotation());
    o.scale.fromArray(n.getScale());
    threeNodes.set(n, o);
    if (o.name) byName.set(o.name, o);
  }

  const sceneRoot = new THREE.Group();
  sceneRoot.rotation.y = -Math.PI / 2;
  for (const n of nodes) {
    const p = n.getParentNode();
    if (p) threeNodes.get(p).add(threeNodes.get(n));
    else sceneRoot.add(threeNodes.get(n));
  }
  sceneRoot.updateMatrixWorld(true);

  const restLocalQuats = [];
  const restWorldQuats = [];
  const parentIndices = [];

  for (const name of BONES) {
    const obj = byName.get(name);
    if (!obj) {
      throw new Error(`Missing required joint ${name} in source GLB`);
    }
    const localQ = obj.quaternion.clone().normalize();
    if (name === 'Root') {
      localQ.premultiply(Q_FACING_ROT_Y).normalize();
    }
    const worldQ = new THREE.Quaternion();
    obj.getWorldQuaternion(worldQ);
    worldQ.normalize();

    const pName = obj.parent?.name || '';
    const pIdx = BONE_INDEX.has(pName) ? BONE_INDEX.get(pName) : -1;

    restLocalQuats.push(localQ.toArray().map((v) => +v.toFixed(6)));
    restWorldQuats.push(worldQ.toArray().map((v) => +v.toFixed(6)));
    parentIndices.push(pIdx);
  }

  const hipObj = byName.get('Hip');
  const hipRest = hipObj.position.toArray();
  return { restLocalQuats, restWorldQuats, parentIndices, hipRest };
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const io = new NodeIO();

  const sources = [
    { id: 'chao_q', file: path.join(ROOT, 'assets', 'source-models', 'chao-q.glb') },
    { id: 'jing_real', file: path.join(ROOT, 'assets', 'source-models', 'jing-real.glb') },
  ];

  const sourceRest = {};
  const clipsMeta = {};
  const frameChunks = [];
  let byteOffset = 0;
  const strideShorts = 3 + BONES.length * 4; // 167 Int16 per frame (334 bytes)

  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();

  for (const src of sources) {
    const doc = await io.read(src.file);
    const root = doc.getRoot();
    const restMeta = buildRestMeta(doc);
    sourceRest[src.id] = {
      hipRest: restMeta.hipRest.map((v) => +v.toFixed(6)),
      restLocalQuats: restMeta.restLocalQuats,
      restWorldQuats: restMeta.restWorldQuats,
    };

    const srcHipRestZ = Math.max(0.05, restMeta.hipRest[2]);

    for (const anim of root.listAnimations()) {
      const rawName = anim.getName();
      const clipId = rawName.replace(/\.\d+$/, '');

      const rotTracks = new Map();
      let hipPosTrack = null;
      let maxDuration = 0;

      for (const ch of anim.listChannels()) {
        const targetNode = ch.getTargetNode();
        const targetName = targetNode ? targetNode.getName() : '';
        const targetPath = ch.getTargetPath();
        const sampler = ch.getSampler();
        const times = sampler.getInput().getArray();
        const values = sampler.getOutput().getArray();
        if (times.length > 0) {
          maxDuration = Math.max(maxDuration, times[times.length - 1]);
        }
        if (targetPath === 'rotation' && BONE_INDEX.has(targetName)) {
          rotTracks.set(targetName, { times, values });
        } else if (targetPath === 'translation' && targetName === 'Hip') {
          hipPosTrack = { times, values };
        }
      }

      const trim = CLIP_TRIM[clipId];
      const tStart = trim ? Math.min(maxDuration, trim.start) : 0;
      const tEnd = trim ? Math.min(maxDuration, trim.end) : maxDuration;
      const clipDuration = Math.max(0.1, tEnd - tStart);

      const frameCount = Math.max(2, Math.round(clipDuration * FPS) + 1);
      const buffer = new Int16Array(frameCount * strideShorts);

      // Frame 0 Hip X/Y anchor
      let hx0 = restMeta.hipRest[0];
      let hy0 = restMeta.hipRest[1];
      if (hipPosTrack) {
        sampleVec3(hipPosTrack.times, hipPosTrack.values, tStart, tmpPos);
        hx0 = tmpPos.x;
        hy0 = tmpPos.y;
      }

      for (let f = 0; f < frameCount; f++) {
        const t = frameCount === 1 ? tStart : tStart + (f / (frameCount - 1)) * clipDuration;
        const base = f * strideShorts;

        // Hip delta ratio (in Root's Z-up space)
        let dxRatio = 0;
        let dyRatio = 0;
        let dzRatio = 0;
        if (hipPosTrack) {
          sampleVec3(hipPosTrack.times, hipPosTrack.values, t, tmpPos);
          dxRatio = clamp(((tmpPos.x - hx0) / srcHipRestZ) * 0.18, -0.12, 0.12);
          dyRatio = clamp(((tmpPos.y - hy0) / srcHipRestZ) * 0.18, -0.12, 0.12);
          dzRatio = clamp((tmpPos.z - srcHipRestZ) / srcHipRestZ, -0.95, 1.2);
        }

        buffer[base] = Math.round(clamp(dxRatio, -3.2, 3.2) * 10000);
        buffer[base + 1] = Math.round(clamp(dyRatio, -3.2, 3.2) * 10000);
        buffer[base + 2] = Math.round(clamp(dzRatio, -3.2, 3.2) * 10000);

        for (let bi = 0; bi < BONES.length; bi++) {
          const boneName = BONES[bi];
          const track = rotTracks.get(boneName);
          if (track) {
            sampleQuat(track.times, track.values, t, tmpQuat);
          } else {
            const rq = restMeta.restLocalQuats[bi];
            tmpQuat.set(rq[0], rq[1], rq[2], rq[3]);
            // Note: Root restLocalQuat already includes Q_FACING_ROT_Y
          }

          if (boneName === 'Root' && track) {
            tmpQuat.premultiply(Q_FACING_ROT_Y).normalize();
          }
          // Hemisphere consistency: keep w >= 0 for smooth slerp across frames
          if (tmpQuat.w < 0) {
            tmpQuat.set(-tmpQuat.x, -tmpQuat.y, -tmpQuat.z, -tmpQuat.w);
          }

          const qOff = base + 3 + bi * 4;
          buffer[qOff] = Math.round(clamp(tmpQuat.x, -1, 1) * 32767);
          buffer[qOff + 1] = Math.round(clamp(tmpQuat.y, -1, 1) * 32767);
          buffer[qOff + 2] = Math.round(clamp(tmpQuat.z, -1, 1) * 32767);
          buffer[qOff + 3] = Math.round(clamp(tmpQuat.w, -1, 1) * 32767);
        }
      }

      const byteLen = buffer.byteLength;
      frameChunks.push(Buffer.from(buffer.buffer, buffer.byteOffset, byteLen));
      clipsMeta[clipId] = {
        source: src.id,
        duration: +clipDuration.toFixed(4),
        fps: FPS,
        frameCount,
        byteOffset,
        byteLength: byteLen,
      };
      byteOffset += byteLen;
    }
  }

  const binBuf = Buffer.concat(frameChunks);
  fs.writeFileSync(OUT_BIN, binBuf);

  const manifest = {
    version: 1,
    fps: FPS,
    strideShorts,
    bones: BONES,
    parentIndices: buildRestMeta(await io.read(sources[0].file)).parentIndices,
    sources: sourceRest,
    clips: clipsMeta,
  };
  fs.writeFileSync(OUT_JSON, JSON.stringify(manifest, null, 2));

  console.log(
    `extract-animations PASSED: ${Object.keys(clipsMeta).length} clips, ${(binBuf.byteLength / 1024).toFixed(1)} KB bin, bones=${BONES.length}`
  );
}

main().catch((err) => {
  console.error('extract-animations FAILED:', err);
  process.exit(1);
});
