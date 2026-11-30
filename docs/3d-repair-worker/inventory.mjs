#!/usr/bin/env node
// Read-only baseline inventory. This is not a glTF or visual validator.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const assets = [
  ['jingjing', 'web/public/models/jingjing.glb'],
  ['chaochao', 'web/public/models/chaochao.glb'],
  ['tripo', 'web/public/models/tripo_girl.glb'],
  ['chao_real', 'web/public/models/chao_real.glb'],
];

// Optional characters that are not production slots yet. Never assert on these.
const optionalAssets = [['girl_casual', 'web/public/models/girl_casual.glb']];

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

export function readGlb(relativePath, base = root) {
  const bytes = fs.readFileSync(path.join(base, relativePath));
  // ASCII "glTF" is little-endian 0x46546c67; a UTF-8 string spells it differently.
  if (bytes.length < 12 || bytes.subarray(0, 4).toString('latin1') !== 'glTF') {
    throw new Error(`${relativePath}: not a GLB`);
  }
  if (bytes.length < 20) throw new Error(`${relativePath}: truncated GLB header`);
  const version = bytes.readUInt32LE(4);
  const total = bytes.readUInt32LE(8);
  const jsonLength = bytes.readUInt32LE(12);
  if (version !== 2 || total !== bytes.length || bytes.readUInt32LE(16) !== CHUNK_JSON) {
    throw new Error(`${relativePath}: invalid GLB 2 header or JSON chunk`);
  }
  if (jsonLength % 4 !== 0 || 20 + jsonLength > total) {
    throw new Error(`${relativePath}: invalid JSON chunk length ${jsonLength} in ${total} bytes`);
  }
  for (let offset = 20 + jsonLength; offset < total; ) {
    // Walk the remaining chunks so a truncated BIN chunk is reported, not ignored.
    if (offset + 8 > total) throw new Error(`${relativePath}: truncated chunk header at ${offset}`);
    const chunkLength = bytes.readUInt32LE(offset);
    const chunkType = bytes.readUInt32LE(offset + 4);
    if (chunkLength % 4 !== 0) throw new Error(`${relativePath}: unaligned chunk length at ${offset}`);
    if (offset + 8 + chunkLength > total) {
      throw new Error(`${relativePath}: chunk 0x${chunkType.toString(16)} overruns the file`);
    }
    if (chunkType === CHUNK_JSON) throw new Error(`${relativePath}: duplicate JSON chunk`);
    offset += 8 + chunkLength;
  }
  const document = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8').trimEnd());
  return { bytes, document };
}

function inspectModel([id, relativePath], base = root) {
  const { bytes, document: gltf } = readGlb(relativePath, base);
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
    extensionsRequired: gltf.extensionsRequired ?? [],
  };
}

function inspectOptionalModel([id, relativePath], base = root) {
  const absolute = path.join(base, relativePath);
  if (!fs.existsSync(absolute)) return { id, file: relativePath, present: false };
  try {
    const model = inspectModel([id, relativePath], base);
    return { id, file: relativePath, present: true, ...model };
  } catch (error) {
    return {
      id,
      file: relativePath,
      present: true,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

// Source paths mirror the prepare-*.mjs inputs of the build pipeline; keep them in sync.
// CHAO_REAL_GLB overrides only the chao_real source, exactly like scripts/prepare-chao-real.mjs.
function sourceAvailability(base = root) {
  const sourceRoot = path.join(base, 'assets', 'source-models');
  const sources = [
    ['jingjing_q', path.join(sourceRoot, '20261127224916_22c24036.glb'), 'scripts/prepare-asset.mjs'],
    ['chaochao_q', path.join(sourceRoot, 'chao-q.glb'), 'scripts/prepare-chao.mjs'],
    ['tripo_jing_real_new', path.join(sourceRoot, 'jing-real-new.glb'), 'scripts/prepare-tripo.mjs'],
    ['chao_real', process.env.CHAO_REAL_GLB || path.join(sourceRoot, 'chao-real.glb'), 'scripts/prepare-chao-real.mjs'],
    ['animation_jing_real', path.join(sourceRoot, 'jing-real.glb'), 'scripts/extract-animations.mjs'],
    ['animation_chao_q', path.join(sourceRoot, 'chao-q.glb'), 'scripts/extract-animations.mjs'],
    ['icon_multiview_front', path.join(sourceRoot, 'jingjing-chaochao-multiview-v2', 'jingjing-front.png'), 'scripts/generate-icon.mjs'],
  ];
  return sources.map(([id, file, consumer]) => ({
    id,
    consumer,
    // Report only whether the ignored source exists: never print the local absolute path.
    exists: fs.existsSync(file),
  }));
}

function sourceStatus(inputs) {
  const missing = inputs.filter((input) => !input.exists).map((input) => input.id);
  return {
    // The whole pipeline cannot be re-run from source unless every input is present.
    rebuildable: missing.length === 0,
    missing,
    note: 'Source assets live in the git-ignored assets/source-models/. Absent sources only mean the pipeline cannot be replayed here; the committed production GLBs in web/public/models/ are still the authority for runtime behavior.',
  };
}

function animationSummary(base = root) {
  const jsonPath = path.join(base, 'web/public/animations/pet_clips.json');
  const binPath = path.join(base, 'web/public/animations/pet_clips.bin');
  const manifest = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  const binary = fs.readFileSync(binPath);
  const clips = manifest.clips ?? {};
  const clipIds = Object.keys(clips).sort();
  const strideShorts = manifest.strideShorts;
  const boneCount = (manifest.bones ?? []).length;
  // Layout (scripts/extract-animations.mjs): strideShorts = 3 hip-translation shorts + 4 per bone.
  const shortsPerFrame =
    Number.isInteger(strideShorts) && Number.isInteger(boneCount) && strideShorts === 3 + boneCount * 4
      ? strideShorts
      : null;
  const clipChecks = clipIds.map((id) => {
    const clip = clips[id];
    const expected = shortsPerFrame === null || !Number.isInteger(clip.frameCount)
      ? null
      : clip.frameCount * shortsPerFrame * 2;
    return {
      id,
      source: clip.source ?? null,
      frameCount: clip.frameCount ?? null,
      byteLength: clip.byteLength ?? null,
      expectedByteLength: expected,
      consistent: expected === null ? null : clip.byteLength === expected,
      withinBinary: Number.isInteger(clip.byteOffset) && Number.isInteger(clip.byteLength)
        ? clip.byteOffset + clip.byteLength <= binary.length
        : false,
    };
  });
  return {
    manifest: 'web/public/animations/pet_clips.json',
    binary: 'web/public/animations/pet_clips.bin',
    version: manifest.version ?? null,
    fps: manifest.fps,
    strideShorts,
    shortsPerFrame,
    boneCount,
    clipCount: clipIds.length,
    clipIds,
    binaryBytes: binary.length,
    // The container is not float32-aligned by design; alignment is checked per clip, above.
    binaryBytesMod4: binary.length % 4,
    clipChecks,
  };
}

export function buildReport(base = root) {
  const sourceInputs = sourceAvailability(base);
  return {
    description: 'Read-only metadata inventory; not a glTF, skin-weight, animation, or visual validator.',
    models: assets.map((asset) => inspectModel(asset, base)),
    optionalModels: optionalAssets.map((asset) => inspectOptionalModel(asset, base)),
    animations: animationSummary(base),
    sourceInputs,
    sourceStatus: sourceStatus(sourceInputs),
  };
}

/** Returns a list of human-readable problems; empty means the report is self-consistent. */
export function checkReport(report) {
  const problems = [];
  for (const model of report.models) {
    if (!/^[a-f0-9]{64}$/.test(model.sha256)) problems.push(`${model.id}: bad sha256`);
    if (!(model.bytes > 0)) problems.push(`${model.id}: empty file`);
    if (!(model.vertices > 0)) problems.push(`${model.id}: no vertices`);
    if (model.triangles === null) problems.push(`${model.id}: index count is not a triangle count`);
    for (const skin of model.skins) {
      if (skin.jointCount !== skin.jointNames.length) problems.push(`${model.id}: joint name/count mismatch`);
      if (skin.jointNames.some((name) => name === null)) problems.push(`${model.id}: unnamed joint`);
    }
  }
  if (!(report.animations.clipCount > 0)) problems.push('animations: no clips');
  if (!(report.animations.boneCount > 0)) problems.push('animations: no bones');
  for (const clip of report.animations.clipChecks) {
    if (clip.consistent === false) {
      problems.push(`animations: ${clip.id} byteLength ${clip.byteLength} != expected ${clip.expectedByteLength}`);
    }
    if (!clip.withinBinary) problems.push(`animations: ${clip.id} runs past the binary`);
  }
  const covered = report.animations.clipChecks.reduce((sum, clip) => sum + (clip.byteLength ?? 0), 0);
  if (covered !== report.animations.binaryBytes) {
    problems.push(`animations: clips cover ${covered} of ${report.animations.binaryBytes} bytes`);
  }
  return problems;
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  try {
    const report = buildReport();
    const problems = checkReport(report);
    if (problems.length > 0) {
      console.error(`Inventory self-check failed:\n- ${problems.join('\n- ')}`);
      process.exitCode = 1;
    } else {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    }
  } catch (error) {
    console.error(`Inventory failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}

