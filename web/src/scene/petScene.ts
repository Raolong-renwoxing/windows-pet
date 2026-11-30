import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  isDuoModel,
  type CharacterModelId,
  type DuoChoreoId,
  type HandZone,
  type HitCircle,
  type HitMask,
  type SoloModelId,
  type StoryClipId,
  type StoryEmoteId,
} from '../core/types.ts';
import { DUO_PRESETS, getModelProfile } from '../core/modelProfiles.ts';
import { PetPhysics, type ExpressionMode } from '../core/petPhysics.ts';
import { resolveTier, type QualityMode, type QualityTier } from '../core/quality.ts';
import type { KeyboardHud } from '../hud/keyboardHud.ts';
import type { StoryHud } from '../hud/storyHud.ts';
import { resolveKeyMeta } from '../core/keyMap.ts';
import { DUO_CHOREO_CATALOG, type PersonaId } from '../story/storyTypes.ts';
import { PetClipPlayer, type PlayClipOptions } from './clipPlayer.ts';
import { JingjingRig } from './jingjingRig.ts';
import { PetEffects } from './effects.ts';
import { MiniKeyboard3D } from './miniKeyboard3d.ts';

interface CharacterActor {
  slot: 'solo' | 'left' | 'right';
  modelId: SoloModelId;
  persona: PersonaId;
  group: THREE.Group;
  rig: JingjingRig;
  keyboard3d: MiniKeyboard3D;
  clipPlayer: PetClipPlayer;
  physics: PetPhysics;
  shadowDisc: THREE.Mesh;
  baseX: number;
  baseYaw: number;
  targetYaw: number;
  currentYaw: number;
  lastSyncedPetCount: number;
}

export interface PlayActorClipOptions extends PlayClipOptions {
  target?: 'left' | 'right' | 'both' | PersonaId;
  partnerReaction?: StoryEmoteId;
  partnerExpression?: ExpressionMode;
}

export class PetScene {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private hemiLight: THREE.HemisphereLight;
  private keyLight: THREE.DirectionalLight;
  private fillLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;
  private shadowTex: THREE.CanvasTexture;
  private effects: PetEffects;
  private physics: PetPhysics;
  private hud: KeyboardHud;
  private storyHud?: StoryHud;

  private actors: CharacterActor[] = [];

  private onReady?: () => void;
  private onHitMask?: (mask: HitMask) => void;
  private onStatsSync?: (todayKeys: number, petCount: number) => void;
  private onUserInputInterrupt?: () => void;
  private onFrameTick?: (dt: number) => void;

  private currentModelId: CharacterModelId | null = null;
  private currentView: 'front' | 'threeQuarter' = 'front';
  private loadToken = 0;

  private rafId = 0;
  private lastRenderMs = 0;
  private lastStepMs = 0;
  private lastHitMaskMs = 0;
  private lastStatsSyncMs = 0;
  private lastSyncedKeys = -1;
  private lastSyncedPets = -1;
  private width = 360;
  private height = 440;

  // Quality / performance
  private qualityMode: QualityMode = 'auto';
  private tier: QualityTier = 'high';
  // GPU-sniffed tier for 'auto' mode — cached so switching back to auto restores it
  // (the sniff itself only runs once at startup; the governor only steps down).
  private autoTier: QualityTier = 'high';
  private envTexture: THREE.Texture | null = null;
  private styleWantsShadow = false;
  private baseHemiIntensity = 0.72;
  private govAccumSec = 0;
  private govFrames = 0;
  private lastTierMs = 0;
  private firstFrameMs = -1;

  // Loop lifecycle
  private started = false;
  private paused = false;
  private frameFn: ((ts: number) => void) | null = null;

  constructor(opts: {
    petCanvas: HTMLCanvasElement;
    fxCanvas: HTMLCanvasElement;
    physics: PetPhysics;
    hud: KeyboardHud;
    storyHud?: StoryHud;
    onReady?: () => void;
    onHitMask?: (mask: HitMask) => void;
    onStatsSync?: (todayKeys: number, petCount: number) => void;
    onUserInputInterrupt?: () => void;
    onFrameTick?: (dt: number) => void;
  }) {
    this.canvas = opts.petCanvas;
    this.physics = opts.physics;
    this.hud = opts.hud;
    this.storyHud = opts.storyHud;
    this.onReady = opts.onReady;
    this.onHitMask = opts.onHitMask;
    this.onStatsSync = opts.onStatsSync;
    this.onUserInputInterrupt = opts.onUserInputInterrupt;
    this.onFrameTick = opts.onFrameTick;
    this.effects = new PetEffects(opts.fxCanvas);

    // Quality tier decides AA (fixed at context creation) and other runtime knobs.
    this.qualityMode = opts.physics.settings.quality;
    this.autoTier = resolveTier(this.qualityMode);
    this.tier = this.autoTier;

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      alpha: true,
      antialias: this.tier !== 'low',
      premultipliedAlpha: true,
      powerPreference: 'default',
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = this.tier !== 'low';
    this.renderer.shadowMap.type = this.tier === 'high' ? THREE.PCFSoftShadowMap : THREE.BasicShadowMap;

    this.scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTexture = pmrem.fromScene(new RoomEnvironment(), 0.045).texture;
    this.scene.environment = this.envTexture;
    pmrem.dispose();

    // Soft studio lighting (tuned dynamically per character model in loadModel)
    this.hemiLight = new THREE.HemisphereLight(0xfff6ee, 0xd8d2e8, 0.72);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xfff4e6, 1.55);
    this.keyLight.position.set(1.6, 2.8, 3.2);
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.left = -0.75;
    this.keyLight.shadow.camera.right = 0.75;
    this.keyLight.shadow.camera.top = 1.35;
    this.keyLight.shadow.camera.bottom = -0.1;
    this.keyLight.shadow.camera.near = 0.5;
    this.keyLight.shadow.camera.far = 8.0;
    this.keyLight.shadow.bias = -0.0004;
    this.keyLight.shadow.normalBias = 0.015;
    this.scene.add(this.keyLight);

    this.fillLight = new THREE.DirectionalLight(0xdbeafe, 0.55);
    this.fillLight.position.set(-2.2, 1.4, 2.0);
    this.scene.add(this.fillLight);

    this.rimLight = new THREE.DirectionalLight(0xffd6e0, 0.85);
    this.rimLight.position.set(-0.6, 2.2, -2.6);
    this.scene.add(this.rimLight);

    this.shadowTex = this.createShadowTexture();

    this.camera = new THREE.PerspectiveCamera(28, 360 / 440, 0.1, 25);
    this.camera.position.set(0, 0.66, 2.86);
    this.camera.lookAt(0, 0.57, 0);

    this.handleResize();
    this.applyQuality();
    window.addEventListener('resize', () => this.handleResize());
  }

  private createShadowTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(64, 64, 4, 64, 64, 62);
    grad.addColorStop(0, 'rgba(18, 12, 16, 0.75)');
    grad.addColorStop(0.55, 'rgba(18, 12, 16, 0.25)');
    grad.addColorStop(1, 'rgba(18, 12, 16, 0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  }

  private createActor(
    slot: 'solo' | 'left' | 'right',
    modelId: SoloModelId,
    baseX: number,
    baseYaw: number,
    primaryPhysics?: PetPhysics
  ): CharacterActor {
    const group = new THREE.Group();
    group.position.set(baseX, 0, 0);
    group.rotation.y = baseYaw;

    const rig = new JingjingRig();
    const keyboard3d = new MiniKeyboard3D();
    const clipPlayer = new PetClipPlayer();
    const phys = primaryPhysics ?? new PetPhysics({ ...this.physics.settings });
    phys.gazeAnchorNormX = slot === 'left' ? 0.28 : slot === 'right' ? 0.72 : 0.5;
    phys.isPlayingFullBodyClip = false;

    const shadowDisc = new THREE.Mesh(
      new THREE.PlaneGeometry(0.64, 0.40),
      new THREE.MeshBasicMaterial({
        map: this.shadowTex,
        transparent: true,
        depthWrite: false,
        opacity: 0.48,
      })
    );
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.set(0, 0.002, 0.02);

    group.add(shadowDisc, rig.rootGroup, keyboard3d.group);

    return {
      slot,
      modelId,
      persona: modelId === 'chao_real' || modelId === 'chaochao' ? 'chaochao' : 'jingjing',
      group,
      rig,
      keyboard3d,
      clipPlayer,
      physics: phys,
      shadowDisc,
      baseX,
      baseYaw,
      targetYaw: baseYaw,
      currentYaw: baseYaw,
      lastSyncedPetCount: phys.petCount,
    };
  }

  private clearActors(): void {
    for (const actor of this.actors) {
      this.scene.remove(actor.group);
    }
    this.disposeActorList(this.actors);
    this.actors = [];
  }

  /** Dispose all GPU resources held by a batch of actors (also works for never-added actors). */
  private disposeActorList(list: CharacterActor[]): void {
    for (const actor of list) {
      actor.group.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (m) this.disposeMaterial(m);
        }
      });
      // Clears face textures, shader uniform textures, and rig state
      actor.rig.dispose();
    }
  }

  private disposeMaterial(m: THREE.Material): void {
    const std = m as THREE.MeshStandardMaterial;
    if (std.map && std.map !== this.shadowTex) std.map.dispose();
    std.normalMap?.dispose();
    std.roughnessMap?.dispose();
    std.emissiveMap?.dispose();
    // Anime style uses ShaderMaterial — textures live in uniforms (e.g. uMap)
    const sh = m as THREE.ShaderMaterial;
    if (sh.uniforms) {
      for (const u of Object.values(sh.uniforms)) {
        const v = (u as { value?: unknown }).value;
        if (v && typeof v === 'object' && (v as THREE.Texture).isTexture && v !== this.shadowTex) {
          (v as THREE.Texture).dispose();
        }
      }
    }
    m.dispose();
  }

  async loadModel(modelId: CharacterModelId): Promise<void> {
    const token = ++this.loadToken;
    this.physics.isPlayingFullBodyClip = false;
    this.physics.storyExpression = null;
    this.physics.storyExpressionTimer = 0;

    const nextActors: CharacterActor[] = [];
    let renderStyle: 'anime' | 'pbr' = 'pbr';
    let exposure = 0.92;

    if (isDuoModel(modelId)) {
      const preset = DUO_PRESETS[modelId];
      renderStyle = preset.renderStyle;
      exposure = preset.toneMappingExposure;
      nextActors.push(
        this.createActor('left', preset.left, -preset.spacingX, preset.baseYaw, this.physics),
        this.createActor('right', preset.right, preset.spacingX, -preset.baseYaw)
      );
    } else {
      const profile = getModelProfile(modelId);
      renderStyle = profile.renderStyle;
      exposure = profile.toneMappingExposure;
      nextActors.push(this.createActor('solo', profile.id, 0, 0, this.physics));
    }

    try {
      await Promise.all(
        nextActors.map(async (actor) => {
          const prof = getModelProfile(actor.modelId);
          await actor.rig.load(prof);
          await actor.clipPlayer.load().catch(() => undefined);
          actor.keyboard3d.setPlacement(prof.keyboard);
        })
      );
    } catch (err) {
      this.disposeActorList(nextActors);
      throw err;
    }

    if (token !== this.loadToken) {
      // Superseded by a newer load — release this fully-loaded batch.
      this.disposeActorList(nextActors);
      return;
    }

    this.clearActors();
    this.actors = nextActors;
    for (const actor of this.actors) {
      this.scene.add(actor.group);
    }

    this.currentModelId = modelId;
    this.renderer.toneMapping =
      renderStyle === 'pbr' ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
    this.renderer.toneMappingExposure = exposure;

    if (renderStyle === 'pbr') {
      this.hemiLight.color.setHex(0xfff7f0);
      this.hemiLight.groundColor.setHex(0xc8c0cf);
      this.baseHemiIntensity = 0.58;

      this.keyLight.color.setHex(0xfff5e8);
      this.keyLight.intensity = 1.38;
      this.keyLight.position.set(1.8, 2.5, 2.6);
      this.styleWantsShadow = true;

      this.fillLight.color.setHex(0xd6e6ff);
      this.fillLight.intensity = 0.56;
      this.fillLight.position.set(-2.3, 1.3, 2.0);

      this.rimLight.color.setHex(0xffe6d4);
      this.rimLight.intensity = 0.72;
      this.rimLight.position.set(-1.0, 2.3, -2.5);
    } else {
      this.hemiLight.color.setHex(0xfff6ee);
      this.hemiLight.groundColor.setHex(0xd8d2e8);
      this.baseHemiIntensity = 0.72;

      this.keyLight.color.setHex(0xfff4e6);
      this.keyLight.intensity = 1.55;
      this.keyLight.position.set(1.6, 2.8, 3.2);
      this.styleWantsShadow = false;

      this.fillLight.color.setHex(0xdbeafe);
      this.fillLight.intensity = 0.55;
      this.fillLight.position.set(-2.2, 1.4, 2.0);

      this.rimLight.color.setHex(0xffd6e0);
      this.rimLight.intensity = 0.85;
      this.rimLight.position.set(-0.6, 2.2, -2.6);
    }

    const duo = isDuoModel(modelId);
    this.keyLight.shadow.camera.left = duo ? -1.15 : -0.75;
    this.keyLight.shadow.camera.right = duo ? 1.15 : 0.75;
    this.keyLight.shadow.camera.updateProjectionMatrix();

    this.setCameraView(this.currentView);
    for (const actor of this.actors) {
      actor.rig.update(1 / 60, actor.physics, actor.keyboard3d, actor.clipPlayer, duo ? 0.45 : 1.0);
    }
    this.applyQuality();
    this.emitHitMask();
  }

  private getActorByTarget(target?: 'left' | 'right' | PersonaId): CharacterActor | undefined {
    if (this.actors.length === 0) return undefined;
    if (this.actors.length === 1 || !target) return this.actors[0];
    if (target === 'left' || target === 'chaochao') {
      return this.actors.find((a) => a.persona === 'chaochao' || a.slot === 'left') ?? this.actors[0];
    }
    return this.actors.find((a) => a.persona === 'jingjing' || a.slot === 'right') ?? this.actors[this.actors.length - 1];
  }

  onKeyEvent(code: string, label: string, down: boolean, hand: HandZone, hostTodayKeys?: number): void {
    this.physics.onKeyEvent(code, label, down, hand, hostTodayKeys);

    if (this.actors.length > 1) {
      const right = this.actors[1];
      right.physics.onKeyEvent(code, label, down, hand);
      right.physics.pendingKeyBadges.length = 0;
      right.physics.pendingParticles.length = 0;
    }

    if (down) {
      let interrupted = false;
      for (const actor of this.actors) {
        if (actor.clipPlayer.isActive() && (actor.clipPlayer.isInterruptible() || actor.clipPlayer.getElapsed() > 0.65)) {
          actor.clipPlayer.stop(0.22);
          actor.targetYaw = actor.baseYaw;
          interrupted = true;
        }
      }
      if (interrupted || this.storyHud?.isBubbleVisible()) {
        for (const actor of this.actors) {
          actor.targetYaw = actor.baseYaw;
        }
        this.onUserInputInterrupt?.();
      }
    }
  }

  onMouseClick(button: 'left' | 'right' | 'middle', down: boolean): void {
    this.physics.onMouseClick(button, down);
    if (this.actors.length > 1) {
      this.actors[1].physics.onMouseClick(button, down);
    }
  }

  interruptForUserInput(): void {
    let interrupted = false;
    for (const actor of this.actors) {
      if (actor.clipPlayer.isActive() && actor.clipPlayer.isInterruptible()) {
        actor.clipPlayer.stop(0.22);
        actor.targetYaw = actor.baseYaw;
        interrupted = true;
      }
    }
    if (interrupted || this.storyHud?.isBubbleVisible()) {
      for (const actor of this.actors) {
        actor.targetYaw = actor.baseYaw;
      }
      this.onUserInputInterrupt?.();
    }
  }

  onCursorSample(
    screenX: number,
    screenY: number,
    winX: number,
    winY: number,
    winW: number,
    winH: number,
    vx: number,
    vy: number
  ): void {
    const duo = this.actors.length > 1;
    const flipped = this.physics.settings.flipHorizontal;
    for (const actor of this.actors) {
      actor.physics.gazeAnchorNormX = duo
        ? actor.slot === 'left'
          ? flipped ? 0.72 : 0.28
          : flipped ? 0.28 : 0.72
        : 0.5;
      actor.physics.onCursorSample(screenX, screenY, winX, winY, winW, winH, vx, vy);
    }
  }

  onHeadHover(localX: number, localY: number, inside: boolean): void {
    if (this.actors.length <= 1) {
      this.physics.onHeadHover(localX, localY, inside);
      return;
    }
    const left = this.actors[0];
    const right = this.actors[1];
    if (!inside) {
      left.physics.onHeadHover(localX, localY, false);
      right.physics.onHeadHover(localX, localY, false);
      return;
    }
    const effX = this.physics.settings.flipHorizontal ? 1 - localX : localX;
    if (effX < 0.5) {
      left.physics.onHeadHover(localX, localY, true);
      right.physics.onHeadHover(localX, localY, false);
    } else {
      left.physics.onHeadHover(localX, localY, false);
      const prevPets = right.physics.petCount;
      right.physics.onHeadHover(localX, localY, true);
      if (right.physics.petCount > prevPets) {
        this.physics.petCount += right.physics.petCount - prevPets;
      }
    }
  }

  setDrag(dragging: boolean, dx: number, dy: number): void {
    for (const actor of this.actors) {
      actor.physics.setDrag(dragging, dx, dy);
      if (dragging && actor.clipPlayer.isActive()) {
        actor.clipPlayer.stop(0.15);
        actor.targetYaw = actor.baseYaw;
      }
    }
  }

  setActorFacing(target: 'left' | 'right' | PersonaId | 'both', yawRad: number | null): void {
    if (this.actors.length === 0) return;
    if (target === 'both') {
      for (const actor of this.actors) {
        actor.targetYaw = yawRad === null ? actor.baseYaw : yawRad;
      }
      return;
    }
    const actor = this.getActorByTarget(target);
    if (actor) {
      actor.targetYaw = yawRad === null ? actor.baseYaw : yawRad;
    }
  }

  triggerActorReaction(
    target: PersonaId | 'both',
    opts: { emote?: StoryEmoteId; expression?: ExpressionMode; particles?: Array<'heart' | 'star' | 'sleepZ' | 'spark'> }
  ): void {
    const targets = target === 'both' ? this.actors : [this.getActorByTarget(target)].filter((a): a is CharacterActor => Boolean(a));
    for (const actor of targets) {
      if (opts.emote) actor.physics.triggerStoryEmote(opts.emote);
      if (opts.expression) actor.physics.setStoryExpression(opts.expression, 3.6);
      if (opts.particles && opts.particles.length > 0) actor.physics.triggerParticles(opts.particles);
    }
  }

  playClip(clipId: StoryClipId, opts: PlayActorClipOptions = {}): boolean {
    if (this.actors.length === 0) return false;
    let started = false;

    if (this.actors.length === 1) {
      const solo = this.actors[0];
      started = solo.clipPlayer.play(clipId, opts);
      solo.physics.wake();
      solo.targetYaw = solo.baseYaw;
    } else if (opts.target === 'both') {
      this.actors.forEach((actor, idx) => {
        const ok = actor.clipPlayer.play(clipId, {
          ...opts,
          delaySec: (opts.delaySec ?? 0) + idx * 0.12,
        });
        actor.physics.wake();
        actor.targetYaw = actor.baseYaw;
        started = started || ok;
      });
    } else {
      const performer = this.getActorByTarget(opts.target ?? 'chaochao');
      const partner = this.actors.find((a) => a !== performer);
      if (performer) {
        started = performer.clipPlayer.play(clipId, opts);
        performer.physics.wake();
        performer.targetYaw = performer.baseYaw;
      }
      if (partner) {
        partner.clipPlayer.stop(0.2);
        partner.targetYaw = partner.slot === 'right' ? -0.34 : 0.34;
        partner.physics.triggerStoryEmote(opts.partnerReaction ?? 'nod', 1.6);
        partner.physics.setStoryExpression(opts.partnerExpression ?? 'pet', 3.2);
      }
    }

    this.storyHud?.setActiveClip(clipId);
    return started;
  }

  playDuoChoreo(duoId: DuoChoreoId, opts: { interruptible?: boolean } = {}): boolean {
    const spec = DUO_CHOREO_CATALOG.find((d) => d.id === duoId);
    if (!spec || this.actors.length === 0) return false;

    const interruptible = opts.interruptible ?? true;
    if (this.actors.length === 1) {
      const solo = this.actors[0];
      const part = solo.persona === 'chaochao' ? spec.chao : spec.jing;
      const ok = solo.clipPlayer.play(part.clip, {
        durationSec: part.durationSec,
        interruptible,
      });
      solo.physics.wake();
      if (part.expression) solo.physics.setStoryExpression(part.expression, 3.6);
      if (part.particles) solo.physics.triggerParticles(part.particles);
      this.storyHud?.setActiveClip(part.clip);
      return ok;
    }

    let okAny = false;
    for (const actor of this.actors) {
      const part = actor.persona === 'chaochao' ? spec.chao : spec.jing;
      const ok = actor.clipPlayer.play(part.clip, {
        durationSec: part.durationSec,
        delaySec: part.delaySec ?? 0,
        interruptible,
      });
      actor.physics.wake();
      actor.targetYaw = part.facingYaw ?? actor.baseYaw;
      if (part.expression) actor.physics.setStoryExpression(part.expression, 3.8);
      if (part.particles && part.particles.length > 0) actor.physics.triggerParticles(part.particles);
      okAny = okAny || ok;
    }
    this.storyHud?.setActiveClip(spec.chao.clip);
    return okAny;
  }

  stopClip(fadeOut = 0.22): void {
    for (const actor of this.actors) {
      actor.clipPlayer.stop(fadeOut);
      actor.targetYaw = actor.baseYaw;
    }
    this.storyHud?.setActiveClip(null);
  }

  async start(initialModel: CharacterModelId = 'chao_real'): Promise<void> {
    await this.loadModel(initialModel);
    this.applySettings();

    const now = performance.now();
    this.lastStepMs = now;
    this.lastRenderMs = now;
    this.emitHitMask();
    this.onReady?.();

    this.started = true;
    this.frameFn = (ts: number) => {
      if (this.paused) {
        this.rafId = 0;
        return;
      }
      this.rafId = requestAnimationFrame(this.frameFn!);
      const anyClipActive = this.actors.some((a) => a.clipPlayer.isActive());
      const maxFps = this.actors.reduce((acc, a) => Math.max(acc, a.physics.recommendedFps()), 15);
      const targetFps =
        this.effects.hasActiveParticles() || anyClipActive || this.storyHud?.isAnimating()
          ? 60
          : this.storyHud?.isBubbleVisible()
            ? Math.max(30, maxFps)
            : maxFps;
      const tierFpsCap = this.tier === 'low' ? 30 : 60;
      const minInterval = 1000 / Math.min(targetFps, tierFpsCap);
      if (ts - this.lastRenderMs < minInterval - 1.5) return;

      const rawDt = (ts - this.lastStepMs) / 1000;
      const dt = Math.min(0.05, Math.max(0.001, rawDt));
      this.lastStepMs = ts;
      this.lastRenderMs = ts;

      // Auto quality governor: step tiers down on sustained low FPS.
      // Only when the scene wants 60fps (never during sleep/idle throttling).
      if (this.qualityMode === 'auto' && this.tier !== 'low' && targetFps >= 60) {
        if (this.firstFrameMs < 0) this.firstFrameMs = ts;
        if (ts - this.firstFrameMs > 5000) {
          // Clamp rawDt: a single large frame gap (occlusion throttling, GC, lock
          // screen with the window still Visible) must not fake an fps collapse.
          this.govAccumSec += Math.min(rawDt, 0.25);
          this.govFrames += 1;
          if (this.govAccumSec >= 2) {
            const fps = this.govFrames / this.govAccumSec;
            if (fps < 24 && ts - this.lastTierMs > 5000) {
              this.tier = this.tier === 'high' ? 'medium' : 'low';
              this.lastTierMs = ts;
              this.applyQuality();
            }
            this.govAccumSec = 0;
            this.govFrames = 0;
          }
        }
      }

      const duo = this.actors.length > 1;
      let activeClipId: StoryClipId | null = null;

      for (const actor of this.actors) {
        actor.clipPlayer.step(dt);
        actor.physics.isPlayingFullBodyClip = actor.clipPlayer.getBlendWeight() > 0.02;
        if (!activeClipId && actor.clipPlayer.getActiveClipId()) {
          activeClipId = actor.clipPlayer.getActiveClipId();
        }
        if (!actor.clipPlayer.isActive() && !this.storyHud?.isCardOpen()) {
          actor.targetYaw = actor.baseYaw;
        }
        actor.currentYaw += (actor.targetYaw - actor.currentYaw) * Math.min(1, dt * 8);
        actor.group.rotation.y = actor.currentYaw;

        actor.physics.step(dt);
        actor.keyboard3d.update(dt, actor.physics);
        actor.rig.update(dt, actor.physics, actor.keyboard3d, actor.clipPlayer, duo ? 0.45 : 1.0);

        // Map left actor particles in-place and drain right actor particles into primary feed
        if (duo) {
          if (actor === this.actors[0]) {
            for (const ev of actor.physics.pendingParticles) {
              ev.nx = 0.08 + ev.nx * 0.42;
            }
          } else {
            while (actor.physics.pendingParticles.length > 0) {
              const ev = actor.physics.pendingParticles.shift()!;
              this.physics.pendingParticles.push({
                ...ev,
                nx: 0.50 + ev.nx * 0.42,
              });
            }
          }
        }
      }

      this.storyHud?.setActiveClip(activeClipId);
      this.onFrameTick?.(dt);
      this.storyHud?.update(dt);
      this.effects.update(dt, this.physics, this.width, this.height);

      const activeZones = new Set<'left' | 'right' | 'center'>();
      for (const code of this.physics.activeKeys) {
        activeZones.add(resolveKeyMeta(code).hand);
      }
      this.hud.update(dt, this.physics, activeZones);

      this.renderer.render(this.scene, this.camera);

      if (ts - this.lastHitMaskMs > 150) {
        this.lastHitMaskMs = ts;
        this.emitHitMask();
      }
      if (ts - this.lastStatsSyncMs > 2500) {
        this.lastStatsSyncMs = ts;
        this.maybeSyncStats();
      }
    };
    this.rafId = requestAnimationFrame(this.frameFn);
  }

  setPaused(paused: boolean): void {
    if (!this.started || this.paused === paused) return;
    this.paused = paused;
    if (paused) {
      if (this.rafId) cancelAnimationFrame(this.rafId);
      this.rafId = 0;
      this.govAccumSec = 0;
      this.govFrames = 0;
      // Drop unconsumed one-shot events — the rAF loop is stopped, so nothing
      // drains these queues while hidden (key badges/particles keep arriving).
      for (const actor of this.actors) {
        actor.physics.pendingKeyBadges.length = 0;
        actor.physics.pendingParticles.length = 0;
      }
      this.physics.pendingKeyBadges.length = 0;
      this.physics.pendingParticles.length = 0;
    } else {
      const now = performance.now();
      this.lastStepMs = now;
      this.lastRenderMs = now;
      if (this.frameFn) this.rafId = requestAnimationFrame(this.frameFn);
    }
  }

  setCameraView(view: 'front' | 'threeQuarter'): void {
    this.currentView = view;
    const modelId = this.currentModelId ?? this.physics.settings.activeModel;
    if (isDuoModel(modelId)) {
      const preset = DUO_PRESETS[modelId];
      const cam = view === 'threeQuarter' ? preset.camera3Q : preset.cameraFront;
      this.camera.position.set(...cam.pos);
      this.camera.lookAt(...cam.target);
    } else {
      const profile = getModelProfile(modelId);
      const preset = view === 'threeQuarter' ? profile.camera3Q : profile.cameraFront;
      this.camera.position.set(...preset.pos);
      this.camera.lookAt(...preset.target);
    }
    this.emitHitMask();
  }

  applySettings(): void {
    this.canvas.classList.toggle('flipped', this.physics.settings.flipHorizontal);
    this.qualityMode = this.physics.settings.quality;
    this.tier = this.qualityMode === 'auto' ? this.autoTier : this.qualityMode;
    // Sync shared display/interaction flags onto secondary actors (replaces per-frame Object.assign)
    for (const actor of this.actors) {
      if (actor !== this.actors[0]) Object.assign(actor.physics.settings, this.physics.settings);
    }
    this.applyQuality();
    if (this.physics.settings.activeModel !== this.currentModelId) {
      void this.loadModel(this.physics.settings.activeModel).catch((err) =>
        console.error('loadModel failed:', err)
      );
    }
    this.emitHitMask();
  }

  private pixelRatioCap(): number {
    const dpr = window.devicePixelRatio || 1;
    const cap = this.tier === 'high' ? 2 : this.tier === 'medium' ? 1.5 : 1;
    return Math.min(dpr, cap);
  }

  /** Apply all runtime-adjustable quality knobs for the current tier. */
  private applyQuality(): void {
    const tier = this.tier;

    // Resolution
    const pr = this.pixelRatioCap();
    if (this.renderer.getPixelRatio() !== pr) {
      this.renderer.setPixelRatio(pr);
      this.renderer.setSize(this.width, this.height, false);
      this.effects.resize(this.width, this.height, pr);
    }

    // Shadows (enabled/type/castShadow changes can require material recompile)
    const shadowOn = tier !== 'low';
    const shadowType = tier === 'high' ? THREE.PCFSoftShadowMap : THREE.BasicShadowMap;
    const shadowActive = shadowOn && this.styleWantsShadow;
    const shadowChanged =
      this.renderer.shadowMap.enabled !== shadowOn ||
      this.renderer.shadowMap.type !== shadowType ||
      this.keyLight.castShadow !== shadowActive;
    this.renderer.shadowMap.enabled = shadowOn;
    this.renderer.shadowMap.type = shadowType;
    this.keyLight.castShadow = shadowActive;
    const mapSize = tier === 'high' ? 1024 : 512;
    if (this.keyLight.shadow.mapSize.x !== mapSize) {
      this.keyLight.shadow.mapSize.set(mapSize, mapSize);
      if (this.keyLight.shadow.map) {
        this.keyLight.shadow.map.dispose();
        this.keyLight.shadow.map = null;
      }
    }
    if (shadowChanged) {
      this.scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (m) m.needsUpdate = true;
        }
      });
    }

    // Image-based lighting
    this.scene.environment = tier === 'low' ? null : this.envTexture;

    // Lights: drop fill/rim on low tier, compensate with hemi
    const full = tier !== 'low';
    this.fillLight.visible = full;
    this.rimLight.visible = full;
    this.hemiLight.intensity = this.baseHemiIntensity + (full ? 0 : 0.3);

    // HUD compositor cost: disable backdrop-filter blur on low tier (CSS side)
    document.documentElement.classList.toggle('no-blur', tier === 'low');

    // Anime outline meshes double the draw count — hide on low tier
    const showOutline = tier !== 'low';
    for (const actor of this.actors) {
      actor.group.traverse((obj) => {
        if (obj.name.endsWith('_Outline')) obj.visible = showOutline;
      });
    }
  }

  emitHitMask(): void {
    if (!this.onHitMask) return;
    const circles: HitCircle[] = [];
    for (const actor of this.actors) {
      circles.push(...actor.rig.computeHitCircles(this.camera, this.physics.settings.flipHorizontal));
    }
    const hudRect = this.hud.getHitRect();
    const storyRects = this.storyHud ? this.storyHud.getHitRects() : [];
    const rects = [...storyRects];
    if (hudRect) rects.push(hudRect);
    this.onHitMask({
      circles,
      rects,
    });
  }

  private maybeSyncStats(): void {
    if (!this.onStatsSync) return;
    if (
      this.physics.todayKeys !== this.lastSyncedKeys ||
      this.physics.petCount !== this.lastSyncedPets
    ) {
      this.lastSyncedKeys = this.physics.todayKeys;
      this.lastSyncedPets = this.physics.petCount;
      this.onStatsSync(this.physics.todayKeys, this.physics.petCount);
    }
  }

  handleResize(): void {
    const w = window.innerWidth || 360;
    const h = window.innerHeight || 440;
    const dpr = this.pixelRatioCap();
    this.width = w;
    this.height = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.effects.resize(w, h, dpr);
  }

  dispose(): void {
    this.started = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = 0;
    this.clearActors();
    this.shadowTex.dispose();
    this.envTexture?.dispose();
    this.renderer.dispose();
  }
}
