import * as THREE from 'three';
import type { StoryClipId } from '../core/types.ts';

type ClipSourceId = 'chao_q' | 'jing_real';

interface ClipManifestEntry {
  source: ClipSourceId;
  duration: number;
  fps: number;
  frameCount: number;
  byteOffset: number;
  byteLength: number;
}

interface SourceRestManifest {
  hipRest: number[];
  restLocalQuats: number[][];
  restWorldQuats: number[][];
}

interface ClipPackManifest {
  version: number;
  fps: number;
  strideShorts: number;
  bones: string[];
  parentIndices: number[];
  sources: Record<ClipSourceId, SourceRestManifest>;
  clips: Record<string, ClipManifestEntry>;
}

interface SharedClipPack {
  manifest: ClipPackManifest;
  clipBuffers: Map<string, Int16Array>;
  restWorldQuats: Map<ClipSourceId, THREE.Quaternion[]>;
  restWorldQuatsInv: Map<ClipSourceId, THREE.Quaternion[]>;
}

let sharedPack: SharedClipPack | null = null;
let sharedLoadPromise: Promise<SharedClipPack> | null = null;

async function loadSharedClipPack(): Promise<SharedClipPack> {
  if (sharedPack) return sharedPack;
  if (sharedLoadPromise) return sharedLoadPromise;

  sharedLoadPromise = (async () => {
    const [metaRes, binRes] = await Promise.all([
      fetch('./animations/pet_clips.json'),
      fetch('./animations/pet_clips.bin'),
    ]);
    if (!metaRes.ok || !binRes.ok) {
      throw new Error('Failed to load pet animation pack');
    }
    const manifest = (await metaRes.json()) as ClipPackManifest;
    const binBuf = await binRes.arrayBuffer();

    const clipBuffers = new Map<string, Int16Array>();
    for (const [id, entry] of Object.entries(manifest.clips)) {
      const view = new Int16Array(binBuf, entry.byteOffset, entry.byteLength / 2);
      clipBuffers.set(id, view);
    }

    const restWorldQuats = new Map<ClipSourceId, THREE.Quaternion[]>();
    const restWorldQuatsInv = new Map<ClipSourceId, THREE.Quaternion[]>();
    for (const srcId of ['chao_q', 'jing_real'] as ClipSourceId[]) {
      const src = manifest.sources[srcId];
      const quats = src.restWorldQuats.map((q) => new THREE.Quaternion(q[0], q[1], q[2], q[3]).normalize());
      const invs = quats.map((q) => q.clone().invert());
      restWorldQuats.set(srcId, quats);
      restWorldQuatsInv.set(srcId, invs);
    }

    sharedPack = { manifest, clipBuffers, restWorldQuats, restWorldQuatsInv };
    return sharedPack;
  })().catch((err) => {
    sharedLoadPromise = null;
    throw err;
  });

  return sharedLoadPromise;
}

export interface ClipSampleResult {
  weight: number;
  source: ClipSourceId;
}

export interface PlayClipOptions {
  durationSec?: number;
  fadeIn?: number;
  fadeOut?: number;
  loop?: boolean;
  speed?: number;
  delaySec?: number;
  interruptible?: boolean;
}

export class PetClipPlayer {
  private pack: SharedClipPack | null = null;

  private activeClipId: StoryClipId | null = null;
  private elapsed = 0;
  private delayRemaining = 0;
  private playDuration = 0;
  private fadeIn = 0.22;
  private fadeOut = 0.28;
  private loop = false;
  private speed = 1;
  private interruptible = true;
  private stopping = false;
  private stopFadeDuration = 0.22;
  private stopFadeElapsed = 0;
  private currentWeight = 0;

  private tmpWorldQuats: THREE.Quaternion[] = [];
  private tmpQ0 = new THREE.Quaternion();
  private tmpQ1 = new THREE.Quaternion();

  async load(): Promise<void> {
    if (this.pack) return;
    const pack = await loadSharedClipPack();
    this.pack = pack;
    this.tmpWorldQuats = pack.manifest.bones.map(() => new THREE.Quaternion());
  }

  getBoneNames(): string[] {
    return this.pack ? this.pack.manifest.bones : [];
  }

  play(clipId: StoryClipId, opts: PlayClipOptions = {}): boolean {
    if (!this.pack) {
      void this.load().then(() => {
        this.play(clipId, opts);
      });
      return false;
    }
    const entry = this.pack.manifest.clips[clipId];
    if (!entry) return false;

    this.activeClipId = clipId;
    this.elapsed = 0;
    this.delayRemaining = Math.max(0, opts.delaySec ?? 0);
    this.speed = opts.speed ?? 1;
    this.loop = opts.loop ?? false;
    this.interruptible = opts.interruptible ?? true;
    this.fadeIn = Math.max(0.05, opts.fadeIn ?? 0.22);
    this.fadeOut = Math.max(0.05, opts.fadeOut ?? 0.28);
    this.playDuration = opts.durationSec
      ? Math.max(0.4, opts.durationSec)
      : this.loop
        ? Infinity
        : entry.duration;
    this.stopping = false;
    this.stopFadeElapsed = 0;
    return true;
  }

  stop(fadeOut = 0.22): void {
    if (!this.activeClipId) return;
    if (this.delayRemaining > 0 || this.currentWeight <= 0.01 || fadeOut <= 0.01) {
      this.activeClipId = null;
      this.delayRemaining = 0;
      this.currentWeight = 0;
      this.stopping = false;
      return;
    }
    this.stopping = true;
    this.stopFadeDuration = fadeOut;
    this.stopFadeElapsed = 0;
  }

  isActive(): boolean {
    return this.activeClipId !== null && (this.currentWeight > 0.005 || this.delayRemaining > 0);
  }

  isInterruptible(): boolean {
    return this.interruptible;
  }

  getElapsed(): number {
    return this.elapsed;
  }

  getActiveClipId(): StoryClipId | null {
    return this.activeClipId;
  }

  getBlendWeight(): number {
    return this.currentWeight;
  }

  step(dt: number): void {
    if (!this.activeClipId || !this.pack) {
      this.currentWeight = 0;
      this.delayRemaining = 0;
      return;
    }
    const entry = this.pack.manifest.clips[this.activeClipId];
    if (!entry) {
      this.activeClipId = null;
      this.currentWeight = 0;
      return;
    }

    if (this.delayRemaining > 0) {
      this.delayRemaining = Math.max(0, this.delayRemaining - dt);
      this.currentWeight = 0;
      return;
    }

    this.elapsed += dt * this.speed;

    if (this.stopping) {
      this.stopFadeElapsed += dt;
      const frac = Math.max(0, 1 - this.stopFadeElapsed / this.stopFadeDuration);
      this.currentWeight = Math.min(this.currentWeight, frac);
      if (frac <= 0.001) {
        this.activeClipId = null;
        this.currentWeight = 0;
        this.stopping = false;
      }
      return;
    }

    if (!this.loop && this.elapsed >= this.playDuration) {
      this.activeClipId = null;
      this.currentWeight = 0;
      return;
    }

    let w = 1;
    if (this.elapsed < this.fadeIn) {
      w = this.elapsed / this.fadeIn;
    }
    if (!this.loop && Number.isFinite(this.playDuration)) {
      const rem = this.playDuration - this.elapsed;
      if (rem < this.fadeOut) {
        w = Math.min(w, Math.max(0, rem / this.fadeOut));
      }
    }
    this.currentWeight = Math.max(0, Math.min(1, w));
  }

  sample(outBoneQuats: THREE.Quaternion[], outHipDelta: THREE.Vector3): ClipSampleResult | null {
    if (!this.activeClipId || !this.pack || this.currentWeight <= 0.001 || this.delayRemaining > 0) {
      return null;
    }
    const entry = this.pack.manifest.clips[this.activeClipId];
    const buf = this.pack.clipBuffers.get(this.activeClipId);
    if (!entry || !buf) return null;

    const bonesCount = this.pack.manifest.bones.length;
    while (outBoneQuats.length < bonesCount) {
      outBoneQuats.push(new THREE.Quaternion());
    }

    const clipDur = Math.max(1e-4, entry.duration);
    const localTime = this.loop || this.playDuration > clipDur
      ? this.elapsed % clipDur
      : Math.min(clipDur, this.elapsed);

    const frameF = (localTime / clipDur) * (entry.frameCount - 1);
    const f0 = Math.max(0, Math.min(entry.frameCount - 1, Math.floor(frameF)));
    const f1 = Math.min(entry.frameCount - 1, f0 + 1);
    const alpha = frameF - f0;

    const stride = this.pack.manifest.strideShorts;
    const b0 = f0 * stride;
    const b1 = f1 * stride;

    const dx0 = buf[b0] / 10000;
    const dy0 = buf[b0 + 1] / 10000;
    const dz0 = buf[b0 + 2] / 10000;
    const dx1 = buf[b1] / 10000;
    const dy1 = buf[b1 + 1] / 10000;
    const dz1 = buf[b1 + 2] / 10000;

    outHipDelta.set(
      dx0 + (dx1 - dx0) * alpha,
      dy0 + (dy1 - dy0) * alpha,
      dz0 + (dz1 - dz0) * alpha
    );

    for (let i = 0; i < bonesCount; i++) {
      const o0 = b0 + 3 + i * 4;
      const o1 = b1 + 3 + i * 4;
      this.tmpQ0.set(buf[o0] / 32767, buf[o0 + 1] / 32767, buf[o0 + 2] / 32767, buf[o0 + 3] / 32767).normalize();
      this.tmpQ1.set(buf[o1] / 32767, buf[o1 + 1] / 32767, buf[o1 + 2] / 32767, buf[o1 + 3] / 32767).normalize();
      outBoneQuats[i].copy(this.tmpQ0).slerp(this.tmpQ1, alpha).normalize();
    }

    return {
      weight: this.currentWeight,
      source: entry.source,
    };
  }

  computeSourceWorldDeltas(
    source: ClipSourceId,
    sampledLocalQuats: THREE.Quaternion[],
    outWorldDeltas: Map<string, THREE.Quaternion>
  ): void {
    if (!this.pack) return;
    const bones = this.pack.manifest.bones;
    const parents = this.pack.manifest.parentIndices;
    const restInvs = this.pack.restWorldQuatsInv.get(source);
    if (!restInvs) return;

    for (let i = 0; i < bones.length; i++) {
      const pIdx = parents[i];
      if (pIdx < 0) {
        this.tmpWorldQuats[i].copy(sampledLocalQuats[i]);
      } else {
        this.tmpWorldQuats[i].copy(this.tmpWorldQuats[pIdx]).multiply(sampledLocalQuats[i]);
      }
      let delta = outWorldDeltas.get(bones[i]);
      if (!delta) {
        delta = new THREE.Quaternion();
        outWorldDeltas.set(bones[i], delta);
      }
      delta.copy(this.tmpWorldQuats[i]).multiply(restInvs[i]).normalize();
    }
  }

  computeSourceWorldQuats(
    sampledLocalQuats: THREE.Quaternion[],
    outWorldQuats: Map<string, THREE.Quaternion>
  ): void {
    if (!this.pack) return;
    const bones = this.pack.manifest.bones;
    const parents = this.pack.manifest.parentIndices;

    for (let i = 0; i < bones.length; i++) {
      const pIdx = parents[i];
      if (pIdx < 0) {
        this.tmpWorldQuats[i].copy(sampledLocalQuats[i]);
      } else {
        this.tmpWorldQuats[i].copy(this.tmpWorldQuats[pIdx]).multiply(sampledLocalQuats[i]);
      }
      let wq = outWorldQuats.get(bones[i]);
      if (!wq) {
        wq = new THREE.Quaternion();
        outWorldQuats.set(bones[i], wq);
      }
      wq.copy(this.tmpWorldQuats[i]).normalize();
    }
  }
}
