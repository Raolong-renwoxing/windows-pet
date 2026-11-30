import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./inventory.mjs', import.meta.url));

test('inventory reports the four production GLBs and animation metadata as JSON', () => {
  const output = execFileSync(process.execPath, [script], { encoding: 'utf8' });
  const report = JSON.parse(output);
  assert.deepEqual(report.models.map((model) => model.id), ['jingjing', 'chaochao', 'tripo', 'chao_real']);
  for (const model of report.models) {
    assert.match(model.sha256, /^[a-f0-9]{64}$/);
    assert.ok(model.bytes > 0);
    assert.ok(model.vertices > 0);
    assert.ok(model.primitiveCount > 0);
    assert.ok(model.skins.length > 0);
    assert.ok(model.skins[0].jointCount > 0);
    assert.equal(model.skins[0].jointNames.length, model.skins[0].jointCount);
    assert.ok(Number.isInteger(model.morphTargetSlots));
  }
  assert.ok(report.animations.boneCount > 0);
  assert.ok(report.animations.clipCount > 0);
  assert.ok(report.animations.binaryBytes > 0);
  assert.ok(report.sourceInputs.every((input) => typeof input.exists === 'boolean'));
});
