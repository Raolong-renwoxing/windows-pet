#!/usr/bin/env node
// Read-only baseline inventory. This is not a glTF or visual validator.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const assets = [
  ['jingjing', 'web/public/models/jingjing.glb'],
  ['chaochao', 'web/public/models/chaochao.glb'],
  ['tripo', 'web/public/models/tripo_girl.glb'],
  ['chao_real', 'web/public/models/chao_real.glb'],
];

function readGlb(relativePath) {
  const bytes = fs.readFileSync(path.join(root, relativePath));
  if (bytes.length < 20 || bytes.readUInt32LE(0) !== 0x46546c67) {
    throw new Error(`${relativePath}: not a GLB`);
  }
  const version = bytes.readUInt32LE(4);
  const total = bytes.readUInt32LE(8);
  const jsonLength = bytes.readUInt32LE(12);
  if (version !== 2 || total !== bytes.length || bytes.readUInt32LE(16) !== 0x4e4f534a || 20 + jsonLength > total) {
    throw new Error(`${relativePath}: invalid GLB 2 header or JSON chunk`);
  }
  const document = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8').trimEnd());
  return { bytes, document };
}

function inspectModel([id, relativePath]) {
  const { bytes, document: gltf } = readGlb(relativePath);
  const accessors = gltf.accessors ?? [];
  const nodes = gltf.nodes ?? [];
  const primitives = (gltf.meshes ?? []).flatMap((mesh) => mesh.primitives ?? []);
  let vertices = 0;
  let triangles = 0;
  let triangleCountKnown = true;
  let morphTargetSlots = 0;
  const modes = new Set();
  for (const primitive of primitives) {
    const position = accessors[primitive.attributes?.POSITION];
    if (!position || !Number.isInteger(position.count)) throw new Error(`${relativePath}: missing POSITION`);
    vertices += position.count;
    const mode = primitive.mode ?? 4;
    modes.add(mode);
    if (mode === 4) {
      const indexAccessor = primitive.indices === undefined ? position : accessors[primitive.indices];
      if (!indexAccessor || !Number.isInteger(indexAccessor.count) || indexAccessor.count % 3 !== 0) {
        throw new Error(`${relativePath}: invalid triangle count`);
      }
      triangles += indexAccessor.count / 3;
    } else {
      triangleCountKnown = false;
    }
    morphTargetSlots += (primitive.targets ?? []).length;
  }
  const skins = (gltf.skins ?? []).map((skin) => ({
    name: skin.name ?? null,
    jointCount: (skin.joints ?? []).length,
    jointNames: (skin.joints ?? []).map((index) => nodes[index]?.name ?? null),
  }));
  return {
    id,
    file: relativePath,
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    meshCount: (gltf.meshes ?? []).length,
    primitiveCount: primitives.length,
    vertices,
    triangles: triangleCountKnown ? triangles : null,
    primitiveModes: [...modes].sort((a, b) => a - b),
    skins,
    morphTargetSlots,
    embeddedAnimations: (gltf.animations ?? []).length,
    materials: (gltf.materials ?? []).map((material) => material.name ?? null),
    extensionsUsed: gltf.extensionsUsed ?? [],
  };
}

function sourceAvailability() {
  const base = path.join(root, 'assets', 'source-models');
  const sources = [
    ['jingjing_q', path.join(base, '20261127224916_22c24036.glb')],
    ['chaochao_q', path.join(base, 'chao-q.glb')],
    ['jingjing_real', path.join(base, 'jing-real-new.glb')],
    ['chaochao_real', process.env.CHAO_REAL_GLB || path.join(base, 'chao-real.glb')],
    ['animation_jing_real', path.join(base, 'jing-real.glb')],
  ];
  return sources.map(([id, file]) => ({ id, exists: fs.existsSync(file) }));
}

function animationSummary() {
  const jsonPath = path.join(root, 'web/public/animations/pet_clips.json');
  const binPath = path.join(root, 'web/public/animations/pet_clips.bin');
  const manifest = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  return {
    manifest: 'web/public/animations/pet_clips.json',
    binary: 'web/public/animations/pet_clips.bin',
    binaryBytes: fs.statSync(binPath).size,
    fps: manifest.fps,
    boneCount: (manifest.bones ?? []).length,
    clipCount: Object.keys(manifest.clips ?? {}).length,
    clipIds: Object.keys(manifest.clips ?? {}).sort(),
  };
}

try {
  const report = {
    description: 'Read-only metadata inventory; not a glTF, skin-weight, animation, or visual validator.',
    models: assets.map(inspectModel),
    animations: animationSummary(),
    sourceInputs: sourceAvailability(),
  };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
} catch (error) {
  console.error(`Inventory failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
