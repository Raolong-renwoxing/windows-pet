import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { HitCircle } from '../core/types.ts';
import { getModelProfile, type ModelProfile } from '../core/modelProfiles.ts';
import type { PetPhysics } from '../core/petPhysics.ts';
import { upgradeJingjingToAnimeStyle, upgradeTripoToStudioPbr } from './animeShader.ts';
import type { PetClipPlayer } from './clipPlayer.ts';
import { solveTwoBoneArmIK } from './ikSolver.ts';
import type { MiniKeyboard3D } from './miniKeyboard3d.ts';

export type BoneKey =
  | 'root'
  | 'pelvis'
  | 'spine'
  | 'chest'
  | 'neck'
  | 'head'
  | 'shoulderL'
  | 'upperArmL'
  | 'forearmL'
  | 'handL'
  | 'fingersL'
  | 'shoulderR'
  | 'upperArmR'
  | 'forearmR'
  | 'handR'
  | 'fingersR'
  | 'capeC'
  | 'capeL'
  | 'capeR'
  | 'hairL'
  | 'hairR'
  | 'legL'
  | 'legR';

const BONE_ALIASES: Record<BoneKey, string[]> = {
  root: ['Root', 'Hips_Root', 'Armature'],
  pelvis: ['Hip', 'Pelvis', 'Hips', 'mixamorig:Hips'],
  spine: ['Spine', 'Spine01', 'Waist', 'mixamorig:Spine'],
  chest: ['Chest', 'Spine02', 'Spine1', 'Spine2', 'mixamorig:Spine1'],
  neck: ['Neck', 'NeckTwist01', 'mixamorig:Neck'],
  head: ['Head', 'mixamorig:Head'],
  shoulderL: ['ShoulderL', 'L_Clavicle', 'LeftShoulder', 'mixamorig:LeftShoulder'],
  upperArmL: ['UpperArmL', 'L_Upperarm', 'LeftArm', 'mixamorig:LeftArm'],
  forearmL: ['ForearmL', 'L_Forearm', 'LeftForeArm', 'mixamorig:LeftForeArm'],
  handL: ['HandL', 'L_Hand', 'LeftHand', 'mixamorig:LeftHand'],
  fingersL: ['FingersL', 'L_HandTip'],
  shoulderR: ['ShoulderR', 'R_Clavicle', 'RightShoulder', 'mixamorig:RightShoulder'],
  upperArmR: ['UpperArmR', 'R_Upperarm', 'RightArm', 'mixamorig:RightArm'],
  forearmR: ['ForearmR', 'R_Forearm', 'RightForeArm', 'mixamorig:RightForeArm'],
  handR: ['HandR', 'R_Hand', 'RightHand', 'mixamorig:RightHand'],
  fingersR: ['FingersR', 'R_HandTip'],
  capeC: ['CapeC', 'Cape', 'Cloak'],
  capeL: ['CapeL'],
  capeR: ['CapeR'],
  hairL: ['HairL'],
  hairR: ['HairR'],
  legL: ['LegL', 'L_Thigh', 'LeftUpLeg', 'mixamorig:LeftUpLeg'],
  legR: ['LegR', 'R_Thigh', 'RightUpLeg', 'mixamorig:RightUpLeg'],
};

interface RestData {
  localQuat: THREE.Quaternion;
  parentWorldQuatInv: THREE.Quaternion;
  parentWorldQuat: THREE.Quaternion;
}

interface NodeRestState {
  obj: THREE.Object3D;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  worldQuat: THREE.Quaternion;
}

const JINGJING_RETARGET_MAP: Array<[string, BoneKey, number]> = [
  ['Pelvis', 'pelvis', 0.42],
  ['Waist', 'spine', 0.62],
  ['Spine02', 'chest', 0.68],
  ['NeckTwist01', 'neck', 0.72],
  ['Head', 'head', 0.85],
  ['L_Thigh', 'legL', 0.45],
  ['R_Thigh', 'legR', 0.45],
];

type FaceExpr = 'normal' | 'blink' | 'happy' | 'hunt';

export class JingjingRig {
  rootGroup = new THREE.Group();
  bones: Partial<Record<BoneKey, THREE.Object3D>> = {};
  private profile: ModelProfile = getModelProfile('chao_real');
  private rest = new Map<BoneKey, RestData>();
  private allNodeRest = new Map<string, NodeRestState>();
  private restBoneDirs = new Map<BoneKey, THREE.Vector3>();
  private isTripoRig = false;
  private blinkMorphRefs: Array<{ mesh: THREE.Mesh; index: number }> = [];
  private smileMorphRefs: Array<{ mesh: THREE.Mesh; index: number }> = [];

  private clipQuats: THREE.Quaternion[] = [];
  private clipHipDelta = new THREE.Vector3();
  private clipWorldDeltas = new Map<string, THREE.Quaternion>();
  private clipWorldQuats = new Map<string, THREE.Quaternion>();
  private tmpTargetWorldQ = new THREE.Quaternion();
  private tmpDeltaScaled = new THREE.Quaternion();
  private tmpIdentityQ = new THREE.Quaternion();
  private tmpDirSrc = new THREE.Vector3();
  private tmpAimQ = new THREE.Quaternion();

  private faceMat: THREE.ShaderMaterial | null = null;
  private faceTextures = new Map<FaceExpr, THREE.Texture>();
  private currentFaceExpr: FaceExpr = 'normal';

  private blinkTimer = 3.2;
  private blinkHold = 0;
  private keyboardReady = 1;

  private leftHandTarget = new THREE.Vector3(0.11, 0.56, 0.24);
  private rightHandTarget = new THREE.Vector3(-0.11, 0.56, 0.24);
  private leftGoalTmp = new THREE.Vector3();
  private rightGoalTmp = new THREE.Vector3();
  private tmpFloorVec = new THREE.Vector3();
  // Floor-contact toe bones (Tripo-family rigs only) + their rest world Y —
  // used by the clip ground clamp so skinned feet never sink through the floor.
  private floorBones: THREE.Object3D[] = [];
  private restFloorY = -1;
  private leftPole = new THREE.Vector3(0.55, -0.65, -0.52);
  private rightPole = new THREE.Vector3(-0.55, -0.65, -0.52);

  private tmpVec = new THREE.Vector3();
  private tmpEuler = new THREE.Euler(0, 0, 0, 'XYZ');
  private tmpDeltaQ = new THREE.Quaternion();
  private tmpParentQ = new THREE.Quaternion();
  private tmpParentQInv = new THREE.Quaternion();
  private tmpLocalDeltaQ = new THREE.Quaternion();

  private clearCurrentModel(): void {
    for (const child of [...this.rootGroup.children]) {
      child.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (!m) continue;
          const std = m as THREE.MeshStandardMaterial;
          std.map?.dispose();
          std.normalMap?.dispose();
          std.roughnessMap?.dispose();
          // Anime style uses ShaderMaterial — textures live in uniforms (e.g. uMap)
          const sh = m as THREE.ShaderMaterial;
          if (sh.uniforms) {
            for (const u of Object.values(sh.uniforms)) {
              const v = (u as { value?: unknown }).value;
              if (v && typeof v === 'object' && (v as THREE.Texture).isTexture) {
                (v as THREE.Texture).dispose();
              }
            }
          }
          m.dispose();
        }
      });
      this.rootGroup.remove(child);
    }
    for (const tex of this.faceTextures.values()) {
      tex.dispose();
    }
    this.bones = {};
    this.rest.clear();
    this.allNodeRest.clear();
    this.restBoneDirs.clear();
    this.isTripoRig = false;
    this.blinkMorphRefs = [];
    this.smileMorphRefs = [];
    this.faceMat = null;
    this.faceTextures.clear();
    this.currentFaceExpr = 'normal';
  }

  /** Release all GPU resources (geometry, materials, textures) and reset rig state. */
  dispose(): void {
    this.clearCurrentModel();
  }
  async load(profile: ModelProfile): Promise<void> {
    this.clearCurrentModel();
    this.profile = profile;
    this.leftPole.set(...profile.ik.leftPole);
    this.rightPole.set(...profile.ik.rightPole);

    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(profile.url);
    const model = gltf.scene;
    this.rootGroup.add(model);

    const byName = new Map<string, THREE.Object3D>();
    model.traverse((obj) => {
      if (obj.name) byName.set(obj.name, obj);
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const dict = mesh.morphTargetDictionary;
        if (dict) {
          for (const [key, idx] of Object.entries(dict)) {
            const low = key.toLowerCase();
            if (low.includes('blink') || low.includes('eye_close')) {
              this.blinkMorphRefs.push({ mesh, index: idx });
            } else if (low.includes('smile') || low.includes('happy')) {
              this.smileMorphRefs.push({ mesh, index: idx });
            }
          }
        }
      }
    });

    if (profile.renderStyle === 'anime') {
      const { faceMaterial } = upgradeJingjingToAnimeStyle(model);
      this.faceMat = faceMaterial;
    } else {
      upgradeTripoToStudioPbr(model, profile.hairSheenColor);
    }

    (Object.keys(BONE_ALIASES) as BoneKey[]).forEach((key) => {
      for (const alias of BONE_ALIASES[key]) {
        const found = byName.get(alias);
        if (found) {
          this.bones[key] = found;
          break;
        }
      }
    });

    if (!this.bones.handL && this.bones.upperArmL && this.bones.upperArmR) {
      this.bones.upperArmL.rotation.z -= 0.78;
      this.bones.upperArmR.rotation.z += 0.78;
    }

    this.snapshotRestPoses();

    // Cache floor-contact bones + rest clearance for the clip ground clamp
    this.floorBones = (['L_ToeBase', 'R_ToeBase'] as string[])
      .map((n) => this.allNodeRest.get(n)?.obj)
      .filter((b): b is THREE.Object3D => !!b);
    if (this.floorBones.length === 2) {
      this.rootGroup.updateMatrixWorld(true);
      let minY = Infinity;
      for (const b of this.floorBones) {
        b.getWorldPosition(this.tmpFloorVec);
        minY = Math.min(minY, this.tmpFloorVec.y);
      }
      this.restFloorY = minY;
    }

    if (profile.renderStyle === 'anime') {
      await this.preloadFaceExpressions();
    }
  }

  private async preloadFaceExpressions(): Promise<void> {
    if (!this.faceMat) return;
    const origMap = this.faceMat.uniforms.uMap.value as THREE.Texture | null;
    const flipY = origMap ? origMap.flipY : false;

    const texLoader = new THREE.TextureLoader();
    const prefix = this.profile.faceTexturePrefix || './textures/face_';
    const entries: Array<[FaceExpr, string]> = [
      ['normal', `${prefix}normal.jpg`],
      ['blink', `${prefix}blink.jpg`],
      ['happy', `${prefix}happy.jpg`],
      ['hunt', `${prefix}hunt.jpg`],
    ];

    await Promise.all(
      entries.map(async ([key, path]) => {
        try {
          const tex = await texLoader.loadAsync(path);
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.flipY = flipY;
          tex.wrapS = THREE.ClampToEdgeWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          tex.needsUpdate = true;
          this.faceTextures.set(key, tex);
          if (key === 'normal' && this.faceMat) {
            this.faceMat.uniforms.uMap.value = tex;
          }
        } catch {
          if (key === 'normal' && origMap) {
            this.faceTextures.set('normal', origMap);
          }
        }
      })
    );
  }

  private snapshotRestPoses(): void {
    this.rootGroup.updateMatrixWorld(true);
    this.allNodeRest.clear();
    this.restBoneDirs.clear();
    this.rootGroup.traverse((obj) => {
      if (!obj.name) return;
      const worldQuat = new THREE.Quaternion();
      obj.getWorldQuaternion(worldQuat);
      this.allNodeRest.set(obj.name, {
        obj,
        pos: obj.position.clone(),
        quat: obj.quaternion.clone(),
        worldQuat,
      });
    });
    this.isTripoRig = this.allNodeRest.has('Hip') && this.allNodeRest.has('L_Upperarm');

    if (!this.isTripoRig) {
      const recordDir = (fromKey: BoneKey, toKey: BoneKey) => {
        const a = this.bones[fromKey];
        const b = this.bones[toKey];
        if (!a || !b) return;
        const pa = new THREE.Vector3();
        const pb = new THREE.Vector3();
        a.getWorldPosition(pa);
        b.getWorldPosition(pb);
        const d = pb.sub(pa);
        if (d.lengthSq() > 1e-6) {
          this.restBoneDirs.set(fromKey, d.normalize());
        }
      };
      recordDir('upperArmL', 'forearmL');
      recordDir('forearmL', 'handL');
      recordDir('upperArmR', 'forearmR');
      recordDir('forearmR', 'handR');
    }

    (Object.keys(this.bones) as BoneKey[]).forEach((key) => {
      const b = this.bones[key];
      if (!b) return;
      const parentWorldQuat = new THREE.Quaternion();
      if (b.parent) {
        b.parent.getWorldQuaternion(parentWorldQuat);
      }
      this.rest.set(key, {
        localQuat: b.quaternion.clone(),
        parentWorldQuat,
        parentWorldQuatInv: parentWorldQuat.clone().invert(),
      });
    });
  }

  private applyCharRot(key: BoneKey, rx: number, ry: number, rz: number): void {
    const b = this.bones[key];
    const r = this.rest.get(key);
    if (!b || !r) return;

    this.tmpEuler.set(rx, ry, rz, 'XYZ');
    this.tmpDeltaQ.setFromEuler(this.tmpEuler);
    this.tmpLocalDeltaQ
      .copy(r.parentWorldQuatInv)
      .multiply(this.tmpDeltaQ)
      .multiply(r.parentWorldQuat);
    b.quaternion.copy(this.tmpLocalDeltaQ).multiply(r.localQuat);
  }

  private applyWorldDelta(key: BoneKey, rx: number, ry: number, rz: number): void {
    const b = this.bones[key];
    if (!b) return;

    this.tmpEuler.set(rx, ry, rz, 'XYZ');
    this.tmpDeltaQ.setFromEuler(this.tmpEuler);
    if (b.parent) {
      b.parent.updateMatrixWorld(true);
      b.parent.getWorldQuaternion(this.tmpParentQ);
      this.tmpParentQInv.copy(this.tmpParentQ).invert();
      this.tmpLocalDeltaQ
        .copy(this.tmpParentQInv)
        .multiply(this.tmpDeltaQ)
        .multiply(this.tmpParentQ);
    } else {
      this.tmpLocalDeltaQ.copy(this.tmpDeltaQ);
    }
    b.quaternion.premultiply(this.tmpLocalDeltaQ);
  }

  update(
    dt: number,
    physics: PetPhysics,
    keyboard3d?: MiniKeyboard3D,
    clipPlayer?: PetClipPlayer,
    hipSwayScale = 1.0
  ): void {
    const t = physics.time;
    const ikCfg = this.profile.ik;
    const kbCfg = this.profile.keyboard;

    // Reset all bones/nodes to rest before procedural + clip layering
    for (const st of this.allNodeRest.values()) {
      st.obj.position.copy(st.pos);
      st.obj.quaternion.copy(st.quat);
    }

    const clipSample = clipPlayer ? clipPlayer.sample(this.clipQuats, this.clipHipDelta) : null;
    const clipWeight = clipSample ? clipSample.weight : 0;

    const wantKb = physics.settings.showKeyboard3d && !physics.isDragging && !physics.isPlayingFullBodyClip ? 1 : 0;
    this.keyboardReady += (wantKb - this.keyboardReady) * Math.min(1, dt * 8);
    const kb = this.keyboardReady * (1 - clipWeight);

    this.updateFaceExpression(dt, physics);

    // 1. Root bounce & squash/stretch (suppressed while full-body mocap drives Hip height)
    const bounceY = physics.bodyBounceY.value * (1 - clipWeight);
    const sq = 1 + (physics.bodySquash.value - 1) * (1 - clipWeight);
    const invSq = 1 / Math.sqrt(Math.max(0.75, sq));
    this.rootGroup.position.set(0, bounceY, 0);
    this.rootGroup.scale.set(invSq, sq, invSq);

    // 2. Pelvis, Spine & Chest (subtle ergonomic desk forward lean when typing on 3D keyboard)
    const breathRot = Math.sin(t * 2.5) * 0.015;
    const deskLean = kb * ikCfg.deskLean;
    this.applyCharRot(
      'pelvis',
      physics.bodyLeanZ.value * 0.35 + physics.dragSwingY.value * 0.18 + deskLean * 0.4,
      physics.headYaw.value * 0.06,
      -physics.bodyLeanX.value * 0.45 - physics.dragSwingX.value * 0.32
    );
    this.applyCharRot(
      'spine',
      physics.bodyLeanZ.value * 0.4 + breathRot * 0.6 + deskLean * 0.6,
      physics.headYaw.value * 0.08,
      -physics.bodyLeanX.value * 0.5 - physics.dragSwingX.value * 0.22
    );
    this.applyCharRot(
      'chest',
      physics.bodyLeanZ.value * 0.45 + breathRot + deskLean * 0.7,
      physics.headYaw.value * 0.1,
      -physics.bodyLeanX.value * 0.55 - physics.dragSwingX.value * 0.18
    );

    // 3. Neck & Head (compensate slightly for deskLean so gaze stays centered)
    this.applyCharRot(
      'neck',
      physics.headPitch.value * 0.30 - deskLean * 0.35,
      physics.headYaw.value * 0.26,
      -physics.headTilt.value * 0.28
    );
    this.applyCharRot(
      'head',
      physics.headPitch.value * 0.72 - deskLean * 0.45,
      physics.headYaw.value * 0.74,
      -physics.headTilt.value * 0.76
    );

    // 4. Reset arm chain to relaxed standing pose (plus subtle idle sway when keyboard is OFF)
    const idleSway = Math.sin(t * 2.1) * 0.025 * (1 - kb);
    const spread = physics.armsSpread.value * (1 - kb * 0.75);
    const tapL = physics.leftArmTap.value;
    const tapR = physics.rightArmTap.value;

    // Slight forward shoulder protraction when resting hands on keyboard; reset hands/fingers before IK
    this.applyCharRot('shoulderL', kb * ikCfg.clavPitch, kb * ikCfg.clavYaw, spread * 0.08);
    this.applyCharRot('upperArmL', physics.dragSwingY.value * 0.15, 0, spread * 0.42 + idleSway + physics.dragSwingX.value * 0.22);
    this.applyCharRot('forearmL', 0, 0, spread * 0.16);
    this.applyCharRot('handL', 0, 0, 0);
    this.applyCharRot('fingersL', 0, 0, 0);

    this.applyCharRot('shoulderR', kb * ikCfg.clavPitch, -kb * ikCfg.clavYaw, -spread * 0.08);
    this.applyCharRot('upperArmR', physics.dragSwingY.value * 0.15, 0, -spread * 0.42 - idleSway + physics.dragSwingX.value * 0.22);
    this.applyCharRot('forearmR', 0, 0, -spread * 0.16);
    this.applyCharRot('handR', 0, 0, 0);
    this.applyCharRot('fingersR', 0, 0, 0);

    // 5. Two-Bone Analytical IK: hands rest directly ON keyboard & strike exact pressed keys
    if (kb > 0.01 && keyboard3d) {
      this.rootGroup.updateMatrixWorld(true);

      const baseLift = kbCfg.liftOffset;
      const leftLift = baseLift - Math.max(0, tapL) * 0.011 + Math.max(0, -tapL) * 0.010;
      const rightLift = baseLift - Math.max(0, tapR) * 0.011 + Math.max(0, -tapR) * 0.010;

      if (tapL > 0.05 || physics.activeKeys.has(physics.lastLeftKeyCode)) {
        const targetCode = physics.lastLeftKeyCode === 'Space' ? 'Space' : physics.lastLeftKeyCode;
        keyboard3d.getKeySurfaceWorldPos(targetCode, 'KeyD', this.leftGoalTmp, leftLift);
        if (targetCode === 'Space') this.leftGoalTmp.x += 0.055;
      } else {
        keyboard3d.getRestHandWorldPos('left', this.leftGoalTmp, baseLift);
      }

      if (tapR > 0.05 || physics.activeKeys.has(physics.lastRightKeyCode)) {
        const targetCode = physics.lastRightKeyCode === 'Space' ? 'Space' : physics.lastRightKeyCode;
        keyboard3d.getKeySurfaceWorldPos(targetCode, 'KeyK', this.rightGoalTmp, rightLift);
        if (targetCode === 'Space') this.rightGoalTmp.x -= 0.055;
      } else {
        keyboard3d.getRestHandWorldPos('right', this.rightGoalTmp, baseLift);
      }

      const chaseAlpha = Math.min(1, dt * 28);
      this.leftHandTarget.lerp(this.leftGoalTmp, chaseAlpha);
      this.rightHandTarget.lerp(this.rightGoalTmp, chaseAlpha);

      solveTwoBoneArmIK({
        upperBone: this.bones.upperArmL,
        forearmBone: this.bones.forearmL,
        handBone: this.bones.handL,
        fingersBone: this.bones.fingersL,
        targetWorldPos: this.leftHandTarget,
        poleWorldDir: this.leftPole,
        blend: kb,
        maxStretch: ikCfg.maxStretch,
        palmLerp: ikCfg.palmLerp,
      });

      solveTwoBoneArmIK({
        upperBone: this.bones.upperArmR,
        forearmBone: this.bones.forearmR,
        handBone: this.bones.handR,
        fingersBone: this.bones.fingersR,
        targetWorldPos: this.rightHandTarget,
        poleWorldDir: this.rightPole,
        blend: kb,
        maxStretch: ikCfg.maxStretch,
        palmLerp: ikCfg.palmLerp,
      });

      // Apply world-space wrist leveling & downward key-strike finger curl AFTER IK
      // so arm swings never flip palms upside-down or invert finger curl direction
      this.applyWorldDelta('handL', kb * ikCfg.handPitch + tapL * ikCfg.tapHandPitch, 0, kb * ikCfg.handRoll);
      this.applyWorldDelta('fingersL', kb * ikCfg.fingerPitch + tapL * ikCfg.tapFingerPitch, 0, 0);
      this.applyWorldDelta('handR', kb * ikCfg.handPitch + tapR * ikCfg.tapHandPitch, 0, -kb * ikCfg.handRoll);
      this.applyWorldDelta('fingersR', kb * ikCfg.fingerPitch + tapR * ikCfg.tapFingerPitch, 0, 0);
    }

    // 6. Three-panel red cape secondary wave motion (Jingjing model)
    const capeWaveC = Math.sin(t * 2.7) * 0.04;
    const capeWaveL = Math.sin(t * 2.7 + 0.7) * 0.05;
    const capeWaveR = Math.sin(t * 2.7 + 1.4) * 0.05;
    const flare = physics.capeFlare.value * 0.36 + Math.abs(physics.dragSwingY.value) * 0.2;
    this.applyCharRot('capeC', flare + capeWaveC, physics.capeSwingX.value * 0.2, -physics.capeSwingX.value * 0.35);
    this.applyCharRot('capeL', flare + capeWaveL, physics.capeSwingX.value * 0.25, 0.06 - physics.capeSwingX.value * 0.35);
    this.applyCharRot('capeR', flare + capeWaveR, physics.capeSwingX.value * 0.25, -0.06 - physics.capeSwingX.value * 0.35);

    // 7. Wavy side/back hair gentle pendulum sway
    const hairBreath = Math.sin(t * 2.2 + 0.5) * 0.025;
    this.applyCharRot('hairL', hairBreath + Math.abs(physics.dragSwingY.value) * 0.15, 0, -physics.dragSwingX.value * 0.28 + 0.02);
    this.applyCharRot('hairR', hairBreath + Math.abs(physics.dragSwingY.value) * 0.15, 0, -physics.dragSwingX.value * 0.28 - 0.02);

    // 8. Legs subtle drag dangle
    this.applyCharRot('legL', physics.dragSwingY.value * 0.22, 0, -physics.dragSwingX.value * 0.38);
    this.applyCharRot('legR', physics.dragSwingY.value * 0.22, 0, -physics.dragSwingX.value * 0.38);

    // 9. Preset 3D mocap clip blending (exact 41-bone playback on Tripo rigs, delta-retargeted on Jingjing)
    if (clipSample && clipWeight > 0.001 && clipPlayer) {
      const boneNames = clipPlayer.getBoneNames();
      if (this.isTripoRig) {
        for (let i = 0; i < boneNames.length; i++) {
          const st = this.allNodeRest.get(boneNames[i]);
          if (!st) continue;
          st.obj.quaternion.slerp(this.clipQuats[i], clipWeight).normalize();
        }
        const hipRest = this.allNodeRest.get('Hip');
        if (hipRest) {
          const restH = Math.max(0.1, hipRest.pos.z);
          hipRest.obj.position.set(
            hipRest.pos.x + this.clipHipDelta.x * restH * clipWeight * hipSwayScale,
            hipRest.pos.y + this.clipHipDelta.y * restH * clipWeight * hipSwayScale,
            hipRest.pos.z * (1 + this.clipHipDelta.z * clipWeight)
          );
        }
      } else {
        // Stage A: Damped world deltas for torso/head/legs (leave ShoulderL/R at rest to protect hair skin weights)
        clipPlayer.computeSourceWorldDeltas(clipSample.source, this.clipQuats, this.clipWorldDeltas);
        this.rootGroup.position.y += this.clipHipDelta.z * 0.22 * clipWeight;
        this.rootGroup.updateMatrixWorld(true);
        for (const [srcBone, targetKey, scale] of JINGJING_RETARGET_MAP) {
          const b = this.bones[targetKey];
          const r = this.rest.get(targetKey);
          const dWorld = this.clipWorldDeltas.get(srcBone);
          if (!b || !r || !dWorld) continue;
          const nodeRest = b.name ? this.allNodeRest.get(b.name) : undefined;
          const baseWorldQ = nodeRest ? nodeRest.worldQuat : r.parentWorldQuat;
          this.tmpDeltaScaled.copy(this.tmpIdentityQ).slerp(dWorld, scale).normalize();
          this.tmpTargetWorldQ.copy(this.tmpDeltaScaled).multiply(baseWorldQ);
          if (b.parent) {
            b.parent.updateMatrixWorld(true);
            b.parent.getWorldQuaternion(this.tmpParentQ);
            this.tmpParentQInv.copy(this.tmpParentQ).invert();
            this.tmpLocalDeltaQ.copy(this.tmpParentQInv).multiply(this.tmpTargetWorldQ).normalize();
          } else {
            this.tmpLocalDeltaQ.copy(this.tmpTargetWorldQ).normalize();
          }
          b.quaternion.slerp(this.tmpLocalDeltaQ, clipWeight).normalize();
        }

        // Stage B: Vector-aim arm alignment (T-pose/A-pose invariant) with puffer jacket & hair clearance
        this.rootGroup.updateMatrixWorld(true);
        clipPlayer.computeSourceWorldQuats(this.clipQuats, this.clipWorldQuats);

        const alignArmBone = (
          srcName: string,
          targetKey: BoneKey,
          clampDir: (dir: THREE.Vector3) => void
        ) => {
          const b = this.bones[targetKey];
          const restDir = this.restBoneDirs.get(targetKey);
          const srcWorldQ = this.clipWorldQuats.get(srcName);
          const nodeRest = b?.name ? this.allNodeRest.get(b.name) : undefined;
          if (!b || !restDir || !srcWorldQ || !nodeRest) return;

          this.tmpDirSrc.set(0, 1, 0).applyQuaternion(srcWorldQ).normalize();
          clampDir(this.tmpDirSrc);
          if (this.tmpDirSrc.lengthSq() < 1e-6) return;
          this.tmpDirSrc.normalize();

          this.tmpAimQ.setFromUnitVectors(restDir, this.tmpDirSrc);
          this.tmpTargetWorldQ.copy(this.tmpAimQ).multiply(nodeRest.worldQuat);

          if (b.parent) {
            b.parent.updateMatrixWorld(true);
            b.parent.getWorldQuaternion(this.tmpParentQ);
            this.tmpParentQInv.copy(this.tmpParentQ).invert();
            this.tmpLocalDeltaQ.copy(this.tmpParentQInv).multiply(this.tmpTargetWorldQ).normalize();
          } else {
            this.tmpLocalDeltaQ.copy(this.tmpTargetWorldQ).normalize();
          }
          b.quaternion.slerp(this.tmpLocalDeltaQ, clipWeight).normalize();
          b.updateMatrixWorld(true);
        };

        alignArmBone('L_Upperarm', 'upperArmL', (d) => {
          d.x = Math.max(d.x, 0.26);
          d.z = Math.max(d.z, -0.06);
          d.y = Math.min(d.y, 0.62);
        });
        alignArmBone('L_Forearm', 'forearmL', (d) => {
          if (d.x < 0.05) d.z = Math.max(d.z, 0.35);
          d.z = Math.max(d.z, -0.05);
        });
        alignArmBone('R_Upperarm', 'upperArmR', (d) => {
          d.x = Math.min(d.x, -0.26);
          d.z = Math.max(d.z, -0.06);
          d.y = Math.min(d.y, 0.62);
        });
        alignArmBone('R_Forearm', 'forearmR', (d) => {
          if (d.x > -0.05) d.z = Math.max(d.z, 0.35);
          d.z = Math.max(d.z, -0.05);
        });
      }
    }

    // 9.5 Ground clamp: clips can drive the hips low enough that skinned feet
    // sink through the floor (audit: 33/48 clips, worst ~2.4cm on tripo
    // crossover_dribble). Lift the root so the lowest toe bone keeps a 4mm
    // rest clearance. Bone-based (cheap); chibi rigs without toe bones skip.
    if (clipWeight > 0.001 && this.restFloorY >= 0 && this.floorBones.length > 0) {
      let minY = Infinity;
      for (const b of this.floorBones) {
        b.getWorldPosition(this.tmpFloorVec);
        if (this.tmpFloorVec.y < minY) minY = this.tmpFloorVec.y;
      }
      const lift = this.restFloorY + 0.004 - minY;
      if (lift > 0) {
        this.rootGroup.position.y += Math.min(lift, 0.06) * clipWeight;
      }
    }

    // 10. Optional native MorphTargets if custom shape-key GLB is used later
    for (const ref of this.blinkMorphRefs) {
      if (ref.mesh.morphTargetInfluences) {
        ref.mesh.morphTargetInfluences[ref.index] = Math.max(
          physics.sleepIntensity.value,
          physics.petIntensity.value * 0.9,
          this.blinkHold > 0 ? 1 : 0
        );
      }
    }
    for (const ref of this.smileMorphRefs) {
      if (ref.mesh.morphTargetInfluences) {
        ref.mesh.morphTargetInfluences[ref.index] = physics.petIntensity.value;
      }
    }
  }

  private updateFaceExpression(dt: number, physics: PetPhysics): void {
    if (!this.faceMat || this.faceTextures.size === 0) return;

    let desired: FaceExpr = 'normal';
    if (physics.storyExpressionTimer > 0 && physics.storyExpression) {
      if (physics.storyExpression === 'pet') desired = 'happy';
      else if (physics.storyExpression === 'sleep') desired = 'blink';
      else if (physics.storyExpression === 'hunt') desired = 'hunt';
      else desired = 'normal';
    } else if (physics.petIntensity.value > 0.32) {
      desired = 'happy';
    } else if (physics.sleepIntensity.value > 0.4) {
      desired = 'blink';
    } else if (physics.huntIntensity.value > 0.38) {
      desired = 'hunt';
    } else {
      if (this.blinkHold > 0) {
        this.blinkHold -= dt;
        desired = 'blink';
      } else {
        this.blinkTimer -= dt;
        if (this.blinkTimer <= 0) {
          this.blinkHold = 0.13;
          this.blinkTimer = 3.2 + Math.random() * 2.4;
          desired = 'blink';
        }
      }
    }

    if (desired !== this.currentFaceExpr) {
      const nextTex = this.faceTextures.get(desired);
      if (nextTex) {
        this.currentFaceExpr = desired;
        this.faceMat.uniforms.uMap.value = nextTex;
      }
    }
  }

  computeHitCircles(camera: THREE.Camera, flipped: boolean): HitCircle[] {
    this.rootGroup.updateMatrixWorld(true);
    const hc = this.profile.hitCircles;

    const project = (worldX: number, worldY: number, worldZ: number) => {
      this.tmpVec.set(worldX, worldY, worldZ).project(camera);
      let nx = (this.tmpVec.x + 1) * 0.5;
      if (flipped) nx = 1 - nx;
      const ny = (1 - this.tmpVec.y) * 0.5;
      return { nx, ny };
    };

    const headObj = this.bones.head;
    const spineObj = this.bones.chest || this.bones.spine;
    const pelvisObj = this.bones.pelvis;

    const headWorld = new THREE.Vector3(0, 0.84, 0.04);
    if (headObj) {
      headObj.getWorldPosition(headWorld);
      headWorld.y += hc.headOffsetY;
    }
    const hp = project(headWorld.x, headWorld.y, headWorld.z);

    const bodyWorld = new THREE.Vector3(0, 0.44, 0.01);
    if (spineObj) {
      spineObj.getWorldPosition(bodyWorld);
    }
    const bp = project(bodyWorld.x, bodyWorld.y, bodyWorld.z);

    const legWorld = new THREE.Vector3(0, 0.16, 0.01);
    if (pelvisObj) {
      pelvisObj.getWorldPosition(legWorld);
      legWorld.y += hc.legOffsetY;
    }
    const lp = project(legWorld.x, legWorld.y, legWorld.z);

    return [
      { x: hp.nx, y: hp.ny, r: hc.headRadius, zone: 'head' },
      { x: bp.nx, y: bp.ny, r: hc.bodyRadius, zone: 'body' },
      { x: lp.nx, y: lp.ny, r: hc.legRadius, zone: 'body' },
    ];
  }
}
