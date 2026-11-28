import test from 'node:test';
import assert from 'node:assert/strict';
import { PetPhysics, Spring1D } from './petPhysics.ts';
import { resolveKeyMeta } from './keyMap.ts';

test('Spring1D converges smoothly and clamps unstable steps', () => {
  const s = new Spring1D(0);
  s.target = 1;
  for (let i = 0; i < 120; i++) {
    s.step(1 / 60);
  }
  assert(Math.abs(s.value - 1) < 1e-2, `expected convergence near 1, got ${s.value}`);
});

test('keyMap classifies left, right, and center keys accurately', () => {
  assert.deepEqual(resolveKeyMeta('KeyA'), { label: 'A', hand: 'left' });
  assert.deepEqual(resolveKeyMeta('KeyL'), { label: 'L', hand: 'right' });
  assert.deepEqual(resolveKeyMeta('Space'), { label: 'Space', hand: 'center' });
  assert.deepEqual(resolveKeyMeta('F2'), { label: 'F2', hand: 'left' });
  assert.deepEqual(resolveKeyMeta('F9'), { label: 'F9', hand: 'right' });
});

test('NKRO multi-key combo triggers jump, stars, and KPM calculation', () => {
  const p = new PetPhysics();
  p.step(1 / 60);

  p.onKeyEvent('KeyW', 'W', true, 'left');
  p.onKeyEvent('KeyA', 'A', true, 'left');
  p.onKeyEvent('KeyD', 'D', true, 'left');
  assert.equal(p.activeKeys.size, 3);
  assert.equal(p.todayKeys, 3);
  assert(p.kpm >= 18, `expected positive KPM, got ${p.kpm}`);
  assert(p.pendingParticles.some((e) => e.kind === 'star'), 'expected star burst on 3-key combo');

  p.onKeyEvent('KeyW', 'W', false, 'left');
  p.onKeyEvent('KeyA', 'A', false, 'left');
  p.onKeyEvent('KeyD', 'D', false, 'left');
  assert.equal(p.activeKeys.size, 0);
});

test('fast mouse shake triggers hunting mode and decays when idle', () => {
  const p = new PetPhysics();
  for (let i = 0; i < 10; i++) {
    p.onCursorSample(800, 400, 100, 100, 360, 440, 3200, 1200);
    p.step(1 / 60);
  }
  assert(p.huntIntensity.value > 0.5, `expected huntIntensity > 0.5, got ${p.huntIntensity.value}`);
  assert.equal(p.expressionMode, 'hunt');

  for (let i = 0; i < 240; i++) {
    p.onCursorSample(280, 280, 100, 100, 360, 440, 0, 0);
    p.step(1 / 60);
  }
  assert(p.huntIntensity.value < 0.05, `expected huntIntensity decay, got ${p.huntIntensity.value}`);
});

test('head petting stroke increments petCount and spawns heart/star', () => {
  const p = new PetPhysics();
  p.onHeadHover(0.4, 0.2, true);
  p.onHeadHover(0.52, 0.2, true);
  p.onHeadHover(0.64, 0.2, true);
  p.step(1 / 60);
  p.step(1 / 60);
  assert(p.petCount >= 1, `expected petCount >= 1, got ${p.petCount}`);
  assert(p.petIntensity.target === 1);
  assert(p.pendingParticles.some((e) => e.kind === 'heart' || e.kind === 'star'));
});

test('45s idle triggers sleep mode and keypress wakes immediately', () => {
  const p = new PetPhysics();
  for (let i = 0; i < 47 * 20; i++) {
    p.step(0.05);
  }
  assert(p.sleepIntensity.value > 0.85, `expected sleepIntensity > 0.85, got ${p.sleepIntensity.value}`);
  assert.equal(p.expressionMode, 'sleep');
  assert(p.pendingParticles.some((e) => e.kind === 'sleepZ'), 'expected sleepZ particle emission');
  p.pendingParticles.length = 0; // simulate renderer consuming queued particles
  assert.equal(p.recommendedFps(), 15);

  p.onKeyEvent('Space', 'Space', true, 'center');
  for (let i = 0; i < 60; i++) {
    p.step(1 / 60);
  }
  assert(p.sleepIntensity.value < 0.1, `expected wake after keypress, got ${p.sleepIntensity.value}`);
});

test('drag physics drives swing and rebound, day change resets todayKeys', () => {
  const p = new PetPhysics();
  p.setTodayDay('2026-11-27');
  p.onKeyEvent('KeyA', 'A', true, 'left');
  assert.equal(p.todayKeys, 1);

  p.setDrag(true, 18, -8);
  for (let i = 0; i < 10; i++) p.step(1 / 60);
  assert(Math.abs(p.dragSwingX.value) > 0.05);

  p.setDrag(false, 0, 0);
  assert(p.bodySquash.value < 0.95);

  p.setTodayDay('2026-11-28');
  assert.equal(p.todayKeys, 0);
});
