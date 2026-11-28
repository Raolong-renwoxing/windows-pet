import type { HandZone, PetSettings, StoryEmoteId } from './types.ts';
import { DEFAULT_SETTINGS } from './types.ts';

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export class Spring1D {
  value: number;
  velocity = 0;
  target: number;

  constructor(initial = 0) {
    this.value = initial;
    this.target = initial;
  }

  step(dt: number, stiffness = 260, damping = 22): void {
    const force = (this.target - this.value) * stiffness;
    const damp = this.velocity * damping;
    this.velocity += (force - damp) * dt;
    this.value += this.velocity * dt;
  }
}

export class Spring2D {
  x: Spring1D;
  y: Spring1D;

  constructor(x = 0, y = 0) {
    this.x = new Spring1D(x);
    this.y = new Spring1D(y);
  }

  setTarget(x: number, y: number): void {
    this.x.target = x;
    this.y.target = y;
  }

  step(dt: number, stiffness = 320, damping = 24): void {
    this.x.step(dt, stiffness, damping);
    this.y.step(dt, stiffness, damping);
  }
}

export type ParticleKind = 'heart' | 'star' | 'sleepZ' | 'spark';

export interface ParticleSpawnEvent {
  kind: ParticleKind;
  nx: number;
  ny: number;
  text?: string;
}

export interface KeyBadgeEvent {
  code: string;
  label: string;
  hand: HandZone;
}

export type ExpressionMode = 'normal' | 'pet' | 'sleep' | 'hunt';

export class PetPhysics {
  settings: PetSettings;

  // Time & activity tracking
  time = 0;
  lastActivityTime = 0;
  statsDay = '';
  todayKeys = 0;
  petCount = 0;
  activeKeys = new Set<string>();
  private keyTimestamps: number[] = [];

  // Mouse & cursor state
  leftMouseDown = false;
  rightMouseDown = false;
  middleMouseDown = false;
  gazeAnchorNormX = 0.5;
  cursorGazeX = 0;
  cursorGazeY = 0;
  private huntEnergy = 0;

  // Head petting state
  private lastPetX = 0;
  private lastPetY = 0;
  private hasPetPoint = false;
  private petHoldTimer = 0;
  private petStrokeAccum = 0;
  private petSparkCooldown = 0;

  // Drag state
  isDragging = false;
  private dragReleaseTimer = 0;

  // Sleep state
  private sleepBubbleTimer = 0;

  // Combo & demo burst
  private comboPulse = 0;
  private demoRemaining = 0;
  private demoStepAccum = 0;
  private demoIndex = 0;

  // Marquee rainbow progress (0..1)
  marqueePhase = 0;
  marqueeBoost = new Spring1D(0);

  // Springs driving 3D rig
  headYaw = new Spring1D(0);
  headPitch = new Spring1D(0);
  headTilt = new Spring1D(0);

  bodyBounceY = new Spring1D(0);
  bodySquash = new Spring1D(1);
  bodyLeanX = new Spring1D(0);
  bodyLeanZ = new Spring1D(0);

  leftArmTap = new Spring1D(0);
  rightArmTap = new Spring1D(0);
  leftAimX = new Spring1D(0);
  leftAimZ = new Spring1D(0);
  rightAimX = new Spring1D(0);
  rightAimZ = new Spring1D(0);
  lastLeftKeyCode = 'KeyD';
  lastRightKeyCode = 'KeyK';
  armsSpread = new Spring1D(0);

  capeFlare = new Spring1D(0);
  capeSwingX = new Spring1D(0);

  dragSwingX = new Spring1D(0);
  dragSwingY = new Spring1D(0);

  huntIntensity = new Spring1D(0);
  petIntensity = new Spring1D(0);
  sleepIntensity = new Spring1D(0);

  // Story & preset clip linkage
  isPlayingFullBodyClip = false;
  storyExpression: ExpressionMode | null = null;
  storyExpressionTimer = 0;
  storyEmote: StoryEmoteId | null = null;
  storyEmoteTimer = 0;
  private storyEmoteDuration = 1.4;

  // One-shot frame events consumed by renderer/HUD
  pendingParticles: ParticleSpawnEvent[] = [];
  pendingKeyBadges: KeyBadgeEvent[] = [];

  constructor(settings: Partial<PetSettings> = {}) {
    this.settings = { ...DEFAULT_SETTINGS, ...settings };
  }

  setTodayDay(dayStr: string): void {
    if (this.statsDay && this.statsDay !== dayStr) {
      this.todayKeys = 0;
    }
    this.statsDay = dayStr;
  }

  get kpm(): number {
    const cutoff = this.time - 10;
    while (this.keyTimestamps.length > 0 && this.keyTimestamps[0] < cutoff) {
      this.keyTimestamps.shift();
    }
    return Math.round(this.keyTimestamps.length * 6);
  }

  get expressionMode(): ExpressionMode {
    if (this.storyExpressionTimer > 0 && this.storyExpression) return this.storyExpression;
    if (this.petIntensity.value > 0.35) return 'pet';
    if (this.sleepIntensity.value > 0.45) return 'sleep';
    if (this.huntIntensity.value > 0.4) return 'hunt';
    return 'normal';
  }

  setStoryExpression(expr: ExpressionMode | null, durationSec = 3.2): void {
    this.storyExpression = expr;
    this.storyExpressionTimer = expr ? durationSec : 0;
  }

  triggerStoryEmote(emote: StoryEmoteId, durationSec = 1.4): void {
    this.wake();
    this.storyEmote = emote;
    this.storyEmoteDuration = Math.max(0.3, durationSec);
    this.storyEmoteTimer = this.storyEmoteDuration;
    if (emote === 'jump') {
      this.bodyBounceY.velocity += 0.46;
      this.bodySquash.value = 0.87;
    } else if (emote === 'cheer') {
      this.bodyBounceY.velocity += 0.34;
      this.bodySquash.value = 0.90;
      this.capeFlare.velocity += 4.2;
    }
  }

  triggerParticles(kinds: ParticleKind[]): void {
    for (let i = 0; i < kinds.length; i++) {
      this.pendingParticles.push({
        kind: kinds[i],
        nx: 0.36 + (i % 3) * 0.14 + (Math.random() - 0.5) * 0.08,
        ny: 0.14 + Math.random() * 0.12,
      });
    }
  }

  wake(): void {
    this.lastActivityTime = this.time;
  }

  onKeyEvent(code: string, label: string, down: boolean, hand: HandZone, hostTodayKeys?: number): void {
    this.wake();
    if (down) {
      const wasDown = this.activeKeys.has(code);
      this.activeKeys.add(code);
      if (!wasDown) {
        if (typeof hostTodayKeys === 'number' && hostTodayKeys >= this.todayKeys) {
          this.todayKeys = hostTodayKeys;
        } else {
          this.todayKeys += 1;
        }
        this.keyTimestamps.push(this.time);
        this.marqueeBoost.target = clamp(this.marqueeBoost.target + 0.35, 0, 1.5);

        if (hand === 'left') {
          this.lastLeftKeyCode = code;
          this.leftArmTap.velocity += 9.5;
          this.leftArmTap.target = 1;
          this.leftAimX.target = ((code.charCodeAt(code.length - 1) % 5) - 2) * 0.08;
          this.leftAimZ.target = ((code.charCodeAt(0) % 3) - 1) * 0.06;
          this.bodyLeanX.target = -0.04;
        } else if (hand === 'right') {
          this.lastRightKeyCode = code;
          this.rightArmTap.velocity += 9.5;
          this.rightArmTap.target = 1;
          this.rightAimX.target = ((code.charCodeAt(code.length - 1) % 5) - 2) * 0.08;
          this.rightAimZ.target = ((code.charCodeAt(0) % 3) - 1) * 0.06;
          this.bodyLeanX.target = 0.04;
        } else {
          this.lastLeftKeyCode = 'Space';
          this.lastRightKeyCode = 'Space';
          this.leftArmTap.velocity += 7.5;
          this.rightArmTap.velocity += 7.5;
          this.leftAimX.target = -0.14;
          this.rightAimX.target = 0.14;
          this.bodyBounceY.velocity += 0.22;
          this.bodySquash.value = 0.92;
        }

        this.bodyBounceY.velocity += 0.14;
        this.pendingKeyBadges.push({ code, label, hand });

        if (this.activeKeys.size >= 3 && this.comboPulse <= 0.1) {
          this.comboPulse = 0.7;
          this.bodyBounceY.velocity += 0.48;
          this.bodySquash.value = 0.86;
          this.capeFlare.velocity += 5.0;
          this.armsSpread.target = 0.65;
          this.pendingParticles.push({ kind: 'star', nx: 0.5, ny: 0.28 });
          this.pendingParticles.push({ kind: 'spark', nx: 0.36, ny: 0.34 });
          this.pendingParticles.push({ kind: 'spark', nx: 0.64, ny: 0.34 });
        }
      }
    } else {
      this.activeKeys.delete(code);
    }
  }

  onMouseClick(button: 'left' | 'right' | 'middle', down: boolean): void {
    this.wake();
    if (button === 'left') this.leftMouseDown = down;
    if (button === 'right') this.rightMouseDown = down;
    if (button === 'middle') this.middleMouseDown = down;
    if (down) {
      this.rightArmTap.velocity += 5.5;
      this.bodyBounceY.velocity += 0.08;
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
    const cx = winX + winW * this.gazeAnchorNormX;
    const cy = winY + winH * 0.38;
    const dx = screenX - cx;
    const dy = screenY - cy;
    const normDist = Math.max(220, Math.min(winW, winH) * 1.4);

    this.cursorGazeX = clamp(dx / normDist, -1, 1);
    this.cursorGazeY = clamp(dy / normDist, -1, 1);

    const speed = Math.hypot(vx, vy);
    if (speed > 260) {
      this.wake();
    }
    if (this.settings.enableHunting && speed > 950) {
      const gain = clamp((speed - 950) / 2600, 0, 1) * 0.24;
      this.huntEnergy = clamp(this.huntEnergy + gain, 0, 1.35);
      if (this.huntEnergy > 0.85 && Math.random() < 0.25) {
        this.pendingParticles.push({
          kind: 'spark',
          nx: 0.5 + (Math.random() - 0.5) * 0.26,
          ny: 0.18 + Math.random() * 0.14,
        });
      }
    }
  }

  onHeadHover(localX: number, localY: number, inside: boolean): void {
    if (!this.settings.enablePetting || !inside || this.isDragging) {
      this.hasPetPoint = false;
      return;
    }
    if (!this.hasPetPoint) {
      this.lastPetX = localX;
      this.lastPetY = localY;
      this.hasPetPoint = true;
      return;
    }
    const move = Math.hypot(localX - this.lastPetX, localY - this.lastPetY);
    this.lastPetX = localX;
    this.lastPetY = localY;

    if (move > 0.004 && move < 0.25) {
      this.wake();
      this.petStrokeAccum += move;
      this.petHoldTimer = 0.55;
      if (this.petStrokeAccum > 0.16) {
        this.petStrokeAccum = 0;
        this.petCount += 1;
        this.pendingParticles.push({
          kind: Math.random() < 0.65 ? 'heart' : 'star',
          nx: clamp(localX, 0.25, 0.75),
          ny: clamp(localY - 0.06, 0.08, 0.45),
        });
      }
    }
  }

  setDrag(dragging: boolean, dx: number, dy: number): void {
    this.wake();
    const wasDragging = this.isDragging;
    this.isDragging = dragging;
    if (dragging && this.settings.enableDragPhysics) {
      this.dragSwingX.target = clamp(-dx * 0.032, -0.5, 0.5);
      this.dragSwingY.target = clamp(dy * 0.025, -0.35, 0.35);
      this.capeSwingX.target = clamp(-dx * 0.045, -0.65, 0.65);
    } else if (wasDragging && !dragging) {
      this.dragSwingX.target = 0;
      this.dragSwingY.target = 0;
      this.capeSwingX.target = 0;
      if (this.settings.enableDragPhysics) {
        this.dragReleaseTimer = 0.35;
        this.bodySquash.value = 0.86;
        this.bodyBounceY.velocity -= 0.18;
      }
    }
  }

  triggerDemoBurst(): void {
    this.wake();
    this.demoRemaining = 2.6;
    this.demoStepAccum = 0.15;
    this.demoIndex = 0;
    this.pendingParticles.push({ kind: 'star', nx: 0.5, ny: 0.2 });
  }

  triggerPetDemo(): void {
    this.wake();
    this.petHoldTimer = 2.4;
    this.petIntensity.target = 1;
    this.petIntensity.value = 1;
    this.pendingParticles.push(
      { kind: 'heart', nx: 0.42, ny: 0.16 },
      { kind: 'star', nx: 0.6, ny: 0.14 }
    );
  }

  resetTodayStats(): void {
    this.todayKeys = 0;
    this.keyTimestamps.length = 0;
  }

  step(rawDt: number): void {
    const dt = clamp(rawDt, 0.001, 0.05);
    this.time += dt;

    // Demo playback
    if (this.demoRemaining > 0) {
      this.demoRemaining -= dt;
      this.demoStepAccum += dt;
      if (this.demoStepAccum >= 0.12) {
        this.demoStepAccum = 0;
        const seq: Array<{ code: string; label: string; hand: HandZone }> = [
          { code: 'KeyJ', label: 'J', hand: 'right' },
          { code: 'KeyI', label: 'I', hand: 'right' },
          { code: 'KeyN', label: 'N', hand: 'right' },
          { code: 'KeyG', label: 'G', hand: 'left' },
          { code: 'Space', label: 'Space', hand: 'center' },
          { code: 'KeyW', label: 'W', hand: 'left' },
          { code: 'KeyA', label: 'A', hand: 'left' },
          { code: 'KeyD', label: 'D', hand: 'left' },
        ];
        const k = seq[this.demoIndex % seq.length];
        this.demoIndex++;
        this.onKeyEvent(k.code, k.label, true, k.hand);
        this.onKeyEvent(k.code, k.label, false, k.hand);
        if (this.demoIndex % 5 === 0) {
          this.pendingParticles.push({
            kind: 'star',
            nx: 0.38 + Math.random() * 0.24,
            ny: 0.18 + Math.random() * 0.12,
          });
        }
      }
    }

    // Decay transient timers
    this.comboPulse = Math.max(0, this.comboPulse - dt);
    this.dragReleaseTimer = Math.max(0, this.dragReleaseTimer - dt);
    this.huntEnergy = Math.max(0, this.huntEnergy - dt * 0.55);
    this.petHoldTimer = Math.max(0, this.petHoldTimer - dt);
    if (this.storyExpressionTimer > 0) {
      this.storyExpressionTimer = Math.max(0, this.storyExpressionTimer - dt);
      if (this.storyExpressionTimer === 0) this.storyExpression = null;
    }
    if (this.storyEmoteTimer > 0) {
      this.storyEmoteTimer = Math.max(0, this.storyEmoteTimer - dt);
      if (this.storyEmoteTimer === 0) this.storyEmote = null;
    }

    // Marquee comet advance
    this.marqueeBoost.target = Math.max(0, this.marqueeBoost.target - dt * 1.4);
    this.marqueeBoost.step(dt, 140, 16);
    const speed = 0.26 + this.marqueeBoost.value * 0.95;
    this.marqueePhase = (this.marqueePhase + dt * speed) % 1;

    // Sleep state (45s idle)
    const idleDuration = this.time - this.lastActivityTime;
    const isSleeping = this.settings.enableSleep && !this.isDragging && idleDuration > 45;
    this.sleepIntensity.target = isSleeping ? 1 : 0;
    this.sleepIntensity.step(dt, 40, 12);

    if (this.sleepIntensity.value > 0.65) {
      this.sleepBubbleTimer += dt;
      if (this.sleepBubbleTimer > 1.35) {
        this.sleepBubbleTimer = 0;
        this.pendingParticles.push({ kind: 'sleepZ', nx: 0.58, ny: 0.22, text: Math.random() < 0.5 ? 'z' : 'Z' });
      }
    } else {
      this.sleepBubbleTimer = 0.9;
    }

    // Hunting & Petting targets
    this.huntIntensity.target = this.settings.enableHunting && this.huntEnergy > 0.42 ? clamp(this.huntEnergy, 0, 1) : 0;
    this.huntIntensity.step(dt, 180, 18);

    this.petIntensity.target = this.settings.enablePetting && this.petHoldTimer > 0 ? 1 : 0;
    this.petIntensity.step(dt, 140, 16);

    if (this.petIntensity.value > 0.6) {
      this.petSparkCooldown -= dt;
      if (this.petSparkCooldown <= 0) {
        this.petSparkCooldown = 0.42;
        this.pendingParticles.push({
          kind: Math.random() < 0.7 ? 'heart' : 'star',
          nx: 0.42 + Math.random() * 0.16,
          ny: 0.16 + Math.random() * 0.08,
        });
      }
    }

    // Head gaze + petting tilt + sleep nod + story micro-emotes
    const flipSign = this.settings.flipHorizontal ? -1 : 1;
    const sleepFade = 1 - this.sleepIntensity.value * 0.85;
    const petNod = this.petIntensity.value * Math.sin(this.time * 5.5) * 0.11;
    const sleepNod = this.sleepIntensity.value * (0.34 + Math.sin(this.time * 1.6) * 0.07);

    let emoteYaw = 0;
    let emotePitch = 0;
    let emoteTilt = 0;
    let emoteLeanZ = 0;
    let emoteSpread = 0;
    if (this.storyEmote && this.storyEmoteTimer > 0) {
      const env = Math.min(1, this.storyEmoteTimer / Math.min(0.35, this.storyEmoteDuration * 0.4));
      const p = this.storyEmoteDuration - this.storyEmoteTimer;
      if (this.storyEmote === 'nod') {
        emotePitch = Math.sin(p * 11) * 0.16 * env;
      } else if (this.storyEmote === 'shake') {
        emoteYaw = Math.sin(p * 14) * 0.24 * env;
        emoteTilt = Math.sin(p * 14) * 0.08 * env;
      } else if (this.storyEmote === 'shy') {
        emoteTilt = 0.22 * env;
        emotePitch = 0.10 * env;
        emoteYaw = Math.sin(p * 4) * 0.10 * env;
      } else if (this.storyEmote === 'leanIn') {
        emoteLeanZ = 0.12 * env;
        emotePitch = -0.06 * env;
      } else if (this.storyEmote === 'cheer' || this.storyEmote === 'jump') {
        emoteSpread = 0.55 * env;
        emoteTilt = Math.sin(p * 7) * 0.12 * env;
      }
    }

    this.headYaw.target = this.cursorGazeX * 0.52 * flipSign * sleepFade + emoteYaw;
    this.headPitch.target = this.cursorGazeY * 0.30 * sleepFade + sleepNod + this.huntIntensity.value * -0.06 + emotePitch;
    this.headTilt.target =
      this.cursorGazeX * 0.09 * flipSign * sleepFade +
      petNod +
      this.dragSwingX.value * 0.35 +
      emoteTilt;

    this.headYaw.step(dt, 210, 22);
    this.headPitch.step(dt, 210, 22);
    this.headTilt.step(dt, 190, 20);

    // Body breathing + bounce + squash + hunt crouch
    const breath = Math.sin(this.time * (isSleeping ? 1.5 : 2.5)) * 0.007;
    this.bodyBounceY.target = breath + (this.isDragging ? 0.025 : 0) - this.huntIntensity.value * 0.015;
    this.bodyBounceY.step(dt, 280, 20);

    this.bodySquash.target = this.huntIntensity.value > 0.3 ? 0.96 : 1;
    this.bodySquash.step(dt, 260, 18);

    if (this.activeKeys.size === 0) {
      this.bodyLeanX.target = 0;
    }
    this.bodyLeanX.step(dt, 200, 18);

    this.bodyLeanZ.target = this.huntIntensity.value * 0.16 + this.petIntensity.value * -0.04 + emoteLeanZ;
    this.bodyLeanZ.step(dt, 180, 18);

    // Arms typing recovery + key aim + spread on hunt/drag/combo
    if (this.leftArmTap.target > 0) this.leftArmTap.target = Math.max(0, this.leftArmTap.target - dt * 13);
    if (this.rightArmTap.target > 0) this.rightArmTap.target = Math.max(0, this.rightArmTap.target - dt * 13);
    this.leftArmTap.step(dt, 560, 26);
    this.rightArmTap.step(dt, 560, 26);
    if (this.activeKeys.size === 0) {
      this.leftAimX.target = 0;
      this.leftAimZ.target = 0;
      this.rightAimX.target = 0;
      this.rightAimZ.target = 0;
    }
    this.leftAimX.step(dt, 300, 22);
    this.leftAimZ.step(dt, 300, 22);
    this.rightAimX.step(dt, 300, 22);
    this.rightAimZ.step(dt, 300, 22);

    if (this.comboPulse <= 0.1) {
      this.armsSpread.target =
        Math.max(
          this.huntIntensity.value * 0.42 + (this.isDragging ? 0.48 : 0) + this.petIntensity.value * 0.12,
          emoteSpread
        );
    }
    this.armsSpread.step(dt, 180, 18);

    // Cape secondary motion
    this.capeFlare.target =
      this.huntIntensity.value * 0.25 +
      (this.isDragging ? 0.3 : 0) +
      Math.sin(this.time * 2.2) * 0.03;
    this.capeFlare.step(dt, 160, 15);
    this.capeSwingX.step(dt, 140, 14);

    this.dragSwingX.step(dt, 170, 15);
    this.dragSwingY.step(dt, 170, 15);
  }

  recommendedFps(): number {
    if (
      this.activeKeys.size > 0 ||
      this.isDragging ||
      this.isPlayingFullBodyClip ||
      this.storyEmoteTimer > 0 ||
      this.dragReleaseTimer > 0 ||
      this.demoRemaining > 0 ||
      this.huntIntensity.value > 0.05 ||
      this.petIntensity.value > 0.05 ||
      this.marqueeBoost.value > 0.05 ||
      this.pendingParticles.length > 0
    ) {
      return 60;
    }
    if (this.sleepIntensity.value > 0.85) {
      return 15;
    }
    return 30;
  }
}
