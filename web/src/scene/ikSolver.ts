import * as THREE from 'three';

const _s = new THREE.Vector3();
const _e = new THREE.Vector3();
const _w = new THREE.Vector3();
const _f = new THREE.Vector3();
const _palm = new THREE.Vector3();
const _toTarget = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _poleOrtho = new THREE.Vector3();
const _eTarget = new THREE.Vector3();
const _curDir = new THREE.Vector3();
const _desDir = new THREE.Vector3();
const _qWorld = new THREE.Quaternion();
const _qParent = new THREE.Quaternion();
const _qParentInv = new THREE.Quaternion();
const _qLocal = new THREE.Quaternion();
const _qIdent = new THREE.Quaternion();
const _qDesired = new THREE.Quaternion();

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function applyWorldDeltaToBone(
  bone: THREE.Object3D,
  qDeltaWorld: THREE.Quaternion,
  blend: number
): void {
  if (bone.parent) {
    bone.parent.getWorldQuaternion(_qParent);
    _qParentInv.copy(_qParent).invert();
    _qLocal.copy(_qParentInv).multiply(qDeltaWorld).multiply(_qParent);
  } else {
    _qLocal.copy(qDeltaWorld);
  }
  if (blend < 0.999) {
    _qLocal.slerp(_qIdent, 1 - blend);
  }
  _qDesired.copy(_qLocal).multiply(bone.quaternion);
  bone.quaternion.copy(_qDesired);
  bone.updateMatrixWorld(true);
}

/**
 * Analytical Two-Bone IK solver using the Law of Cosines.
 * Positions the chibi palm/knuckles cleanly onto a 3D keycap surface
 * without Euler guesswork or Blender bone-roll ambiguity.
 */
export function solveTwoBoneArmIK(opts: {
  upperBone: THREE.Object3D | undefined;
  forearmBone: THREE.Object3D | undefined;
  handBone: THREE.Object3D | undefined;
  fingersBone: THREE.Object3D | undefined;
  targetWorldPos: THREE.Vector3;
  poleWorldDir: THREE.Vector3;
  blend: number;
  maxStretch?: number;
  palmLerp?: number;
}): void {
  const {
    upperBone,
    forearmBone,
    handBone,
    fingersBone,
    targetWorldPos,
    poleWorldDir,
    blend,
    maxStretch = 1.16,
    palmLerp = 0.35,
  } = opts;
  if (!upperBone || !forearmBone || !handBone || blend <= 0.01) return;

  upperBone.updateMatrixWorld(true);
  upperBone.getWorldPosition(_s);
  forearmBone.getWorldPosition(_e);
  handBone.getWorldPosition(_w);
  if (fingersBone) {
    fingersBone.getWorldPosition(_f);
    _palm.copy(_w).lerp(_f, palmLerp);
  } else {
    _palm.copy(_w);
  }

  let l1 = _s.distanceTo(_e);
  let l2 = _e.distanceTo(_palm);
  if (l1 < 0.01 || l2 < 0.01) return;

  _toTarget.subVectors(targetWorldPos, _s);
  const rawDist = _toTarget.length();
  if (rawDist < 1e-4) return;
  _dir.copy(_toTarget).divideScalar(rawDist);

  // Subtle reach assist so short sleeves can reach home row without elbow pop
  const maxReach = (l1 + l2) * 0.985;
  if (rawDist > maxReach && maxStretch > 1.0) {
    const scale = Math.min(maxStretch, rawDist / maxReach);
    l1 *= scale;
    l2 *= scale;
  }

  const minReach = Math.abs(l1 - l2) + 0.008;
  const dist = clamp(rawDist, minReach, (l1 + l2) * 0.995);

  _poleOrtho.copy(poleWorldDir).addScaledVector(_dir, -_dir.dot(poleWorldDir));
  if (_poleOrtho.lengthSq() < 1e-6) {
    _poleOrtho.set(0, -1, 0);
  } else {
    _poleOrtho.normalize();
  }

  const cosA = clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  _eTarget
    .copy(_s)
    .addScaledVector(_dir, l1 * cosA)
    .addScaledVector(_poleOrtho, l1 * sinA);

  // 1. Aim upper arm bone toward solved elbow
  _curDir.subVectors(_e, _s).normalize();
  _desDir.subVectors(_eTarget, _s).normalize();
  _qWorld.setFromUnitVectors(_curDir, _desDir);
  applyWorldDeltaToBone(upperBone, _qWorld, blend);

  // 2. Aim forearm bone toward keycap target
  forearmBone.getWorldPosition(_e);
  handBone.getWorldPosition(_w);
  if (fingersBone) {
    fingersBone.getWorldPosition(_f);
    _palm.copy(_w).lerp(_f, palmLerp);
  } else {
    _palm.copy(_w);
  }
  _curDir.subVectors(_palm, _e).normalize();
  _desDir.subVectors(targetWorldPos, _e).normalize();
  _qWorld.setFromUnitVectors(_curDir, _desDir);
  applyWorldDeltaToBone(forearmBone, _qWorld, blend);
}
