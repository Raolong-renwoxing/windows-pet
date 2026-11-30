import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { buildReport, checkReport, readGlb } from './inventory.mjs';

const script = fileURLToPath(new URL('./inventory.mjs', import.meta.url));
const repoRoot = path.resolve(path.dirname(script), '../..');

const PRODUCTION_IDS = ['jingjing', 'chaochao', 'tripo', 'chao_real'];

test('inventory reports the four production GLBs, animations, and source status as JSON', () => {
  const output = execFileSync(process.execPath, [script], { encoding: 'utf8', cwd: repoRoot });
  const report = JSON.parse(output);

  // Production slots are a contract: exactly these, in this order, and none of them optional.
  assert.deepEqual(report.models.map((model) => model.id), PRODUCTION_IDS);
  for (const model of report.models) {
    assert.match(model.sha256, /^[a-f0-9]{64}$/);
    assert.ok(model.bytes > 0);
    assert.ok(model.vertices > 0);
    assert.ok(model.primitiveCount > 0);
    assert.ok(model.meshCount > 0);
    assert.ok(model.skins.length > 0);
    assert.ok(model.skins[0].jointCount > 0);
    assert.equal(model.skins[0].jointNames.length, model.skins[0].jointCount);
    assert.ok(Number.isInteger(model.morphTargetSlots));
    assert.ok(Array.isArray(model.materials));
    // Triangles must be a real count, not silently nulled out by an odd primitive mode.
    assert.ok(Number.isInteger(model.triangles), `${model.id} triangles should be countable`);
  }

  assert.ok(report.animations.boneCount > 0);
  assert.ok(report.animations.clipCount > 0);
  assert.equal(report.animations.clipIds.length, report.animations.clipCount);
  assert.ok(report.animations.binaryBytes > 0);
  // Every clip's declared byte range must match its own frame/bone/stride math.
  for (const clip of report.animations.clipChecks) {
    assert.equal(clip.consistent, true, `${clip.id} byteLength should match frameCount * bones * stride * 2`);
    assert.equal(clip.withinBinary, true, `${clip.id} must stay inside the binary`);
  }

  // Source presence is environment-dependent; only the shape is asserted here.
  assert.ok(report.sourceInputs.length > 0);
  for (const input of report.sourceInputs) {
    assert.equal(typeof input.exists, 'boolean');
    assert.equal(typeof input.consumer, 'string');
    assert.ok(!path.isAbsolute(input.id), 'source ids must be portable, not local paths');
    assert.ok(!JSON.stringify(input).includes(os.homedir()), 'report must not leak the home path');
  }
  assert.equal(typeof report.sourceStatus.rebuildable, 'boolean');
  assert.equal(report.sourceStatus.missing.length, report.sourceInputs.filter((i) => !i.exists).length);

  assert.deepEqual(checkReport(report), [], 'a passing report must be self-consistent');
});

test('optional characters never become production slots', () => {
  const report = buildReport();
  const optionalIds = report.optionalModels.map((model) => model.id);
  for (const id of optionalIds) {
    assert.ok(!PRODUCTION_IDS.includes(id), `${id} must not be asserted as a production character`);
  }
  for (const model of report.optionalModels) {
    if (!model.present) continue;
    // Present optional models may still fail inspection; that must be surfaced, not thrown.
    if (model.error) assert.equal(model.sha256, undefined);
  }
});

test('source inputs point at the real files the build pipeline reads', () => {
  // Regression: sourceAvailability() once built every path off `base` instead of
  // `base/assets/source-models`, so `exists` was always false and the report
  // claimed the pipeline was unreplayable even on a machine that had all sources.
  const prefixed = path.join(repoRoot, 'assets', 'source-models');
  const report = buildReport();
  const byId = new Map(report.sourceInputs.map((input) => [input.id, input]));

  assert.ok(byId.has('jingjing_q'));
  assert.ok(byId.has('chao_real'));
  assert.ok(byId.has('icon_multiview_front'), 'generate-icon input must be inventoried');

  // Every input's real path must live under assets/source-models (or the CHAO_REAL_GLB override).
  for (const input of report.sourceInputs) {
    const consumerPath = path.join(repoRoot, input.consumer);
    assert.ok(fs.existsSync(consumerPath), `${input.consumer} should exist`);
    if (input.id === 'chao_real' && process.env.CHAO_REAL_GLB) continue;
    const label = input.id === 'icon_multiview_front'
      ? path.join(prefixed, 'jingjing-chaochao-multiview-v2', 'jingjing-front.png')
      : null;
    assert.ok(label === null || fs.existsSync(label) || !fs.existsSync(prefixed), `${input.id} path shape`);
  }

  // When the ignored source tree is present, at least one input must resolve:
  // a report that finds nothing on a populated tree is the old bug.
  if (fs.existsSync(prefixed)) {
    const found = report.sourceInputs.filter((input) => input.exists).length;
    assert.ok(found > 0, `assets/source-models exists but no source input resolved: ${JSON.stringify(report.sourceInputs)}`);
  }
});

test('readGlb rejects malformed containers instead of trusting the header', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inventory-glb-'));
  const write = (name, bytes) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, bytes);
    return name;
  };
  const pad = (len) => Buffer.from(' '.repeat(len), 'utf8');
  const jsonText = Buffer.from('{"asset":{"version":"2.0"}}', 'utf8');
  // Chunk lengths must be 4-byte aligned; glTF pads JSON chunks with spaces.
  const json = Buffer.concat([jsonText, pad((4 - (jsonText.length % 4)) % 4)]);

  const header = (total, jsonLength) => {
    const buf = Buffer.alloc(20);
    buf.writeUInt32LE(0x46546c67, 0);
    buf.writeUInt32LE(2, 4);
    buf.writeUInt32LE(total, 8);
    buf.writeUInt32LE(jsonLength, 12);
    buf.writeUInt32LE(0x4e4f534a, 16);
    return buf;
  };

  const good = Buffer.concat([header(20 + json.length, json.length), json]);
  assert.doesNotThrow(() => readGlb(write('good.glb', good), dir));

  const badTotal = Buffer.concat([header(20 + json.length + 8, json.length), json]);
  assert.throws(() => readGlb(write('bad-total.glb', badTotal), dir), /invalid GLB 2 header/);

  const unaligned = Buffer.concat([header(20 + json.length, json.length - 1), json]);
  assert.throws(() => readGlb(write('unaligned.glb', unaligned), dir), /JSON chunk length/);

  // A declared BIN chunk that overruns the file must be caught, not ignored.
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(64, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  const truncatedBin = Buffer.concat([header(20 + json.length + 8, json.length), json, binHeader]);
  assert.throws(() => readGlb(write('truncated-bin.glb', truncatedBin), dir), /overruns the file/);

  const notGlb = Buffer.from('RIFF\x00\x00\x00\x00WEBPVP8 this-is-not-glb', 'latin1');
  assert.throws(() => readGlb(write('not.glb', notGlb), dir), /not a GLB/);

  fs.rmSync(dir, { recursive: true, force: true });
});
