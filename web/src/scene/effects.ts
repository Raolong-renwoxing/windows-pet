import type { ParticleKind, PetPhysics } from '../core/petPhysics.ts';

interface Particle {
  kind: ParticleKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  lifetime: number;
  size: number;
  rotation: number;
  vr: number;
  text?: string;
}

export class PetEffects {
  private fxCanvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private particles: Particle[] = [];
  private spriteCache = new Map<string, HTMLCanvasElement>();
  private needsClear = false;

  constructor(fxCanvas: HTMLCanvasElement) {
    this.fxCanvas = fxCanvas;
    const ctx = fxCanvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable for fx-canvas');
    this.ctx = ctx;
  }

  private drawFourPointStar(g: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
    g.save();
    g.translate(cx, cy);
    g.beginPath();
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4;
      const rad = i % 2 === 0 ? r : r * 0.28;
      const px = Math.cos(ang) * rad;
      const py = Math.sin(ang) * rad;
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.closePath();
    g.fill();
    g.restore();
  }

  private drawHeart(g: CanvasRenderingContext2D, r: number): void {
    g.beginPath();
    g.moveTo(0, r * 0.35);
    g.bezierCurveTo(-r, -r * 0.45, -r * 0.5, -r * 1.15, 0, -r * 0.45);
    g.bezierCurveTo(r * 0.5, -r * 1.15, r, -r * 0.45, 0, r * 0.35);
    g.closePath();
    g.fill();
  }

  /**
   * Pre-rendered glow sprites (heart/star/spark) — replaces per-frame shadowBlur,
   * which is expensive on weak GPUs.
   */
  private getSprite(kind: 'heart' | 'star' | 'spark'): HTMLCanvasElement {
    let spr = this.spriteCache.get(kind);
    if (spr) return spr;
    const size = 64;
    const radius = 16;
    spr = document.createElement('canvas');
    spr.width = size;
    spr.height = size;
    const g = spr.getContext('2d')!;
    g.translate(size / 2, size / 2);
    if (kind === 'heart') {
      g.fillStyle = '#ff6b9d';
      g.shadowColor = 'rgba(255, 107, 157, 0.55)';
      g.shadowBlur = 8;
      this.drawHeart(g, radius);
    } else {
      g.fillStyle = kind === 'star' ? '#ffd166' : '#fff3b0';
      g.shadowColor = 'rgba(255, 209, 102, 0.7)';
      g.shadowBlur = 10;
      this.drawFourPointStar(g, 0, 0, radius);
    }
    this.spriteCache.set(kind, spr);
    return spr;
  }

  resize(width: number, height: number, dpr: number): void {
    this.fxCanvas.width = Math.max(1, Math.round(width * dpr));
    this.fxCanvas.height = Math.max(1, Math.round(height * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  hasActiveParticles(): boolean {
    return this.particles.length > 0;
  }

  update(dt: number, physics: PetPhysics, width: number, height: number): void {
    while (physics.pendingParticles.length > 0) {
      const ev = physics.pendingParticles.shift()!;
      const px = (physics.settings.flipHorizontal ? 1 - ev.nx : ev.nx) * width;
      const py = ev.ny * height;
      this.particles.push({
        kind: ev.kind,
        x: px,
        y: py,
        vx: (Math.random() - 0.5) * (ev.kind === 'sleepZ' ? 14 : 44),
        vy: ev.kind === 'sleepZ' ? -32 - Math.random() * 14 : -58 - Math.random() * 34,
        age: 0,
        lifetime: ev.kind === 'sleepZ' ? 1.85 : 1.05,
        size: ev.kind === 'heart' ? 10 : ev.kind === 'star' ? 11 : ev.kind === 'sleepZ' ? 14 : 7,
        rotation: (Math.random() - 0.5) * 0.4,
        vr: (Math.random() - 0.5) * 1.6,
        text: ev.text,
      });
    }

    const g = this.ctx;
    // Skip clearing when nothing was drawn last frame (idle windows are common)
    if (this.particles.length === 0) {
      if (this.needsClear) {
        g.clearRect(0, 0, width, height);
        this.needsClear = false;
      }
      return;
    }
    this.needsClear = true;
    g.clearRect(0, 0, width, height);

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age >= p.lifetime) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt + (p.kind === 'sleepZ' ? Math.sin(p.age * 4) * 10 * dt : 0);
      p.y += p.vy * dt;
      p.vy *= Math.max(0, 1 - 0.9 * dt);
      p.rotation += p.vr * dt;

      const t = p.age / p.lifetime;
      const alpha = t < 0.18 ? t / 0.18 : 1 - (t - 0.18) / 0.82;
      const scale = t < 0.2 ? 0.6 + (t / 0.2) * 0.5 : 1.1 - t * 0.25;

      g.save();
      g.translate(p.x, p.y);
      g.rotate(p.rotation);
      g.scale(scale, scale);
      g.globalAlpha = Math.max(0, alpha);

      if (p.kind === 'heart' || p.kind === 'star' || p.kind === 'spark') {
        // Pre-rendered sprite with glow baked in — no per-frame shadowBlur
        const spr = this.getSprite(p.kind);
        const dest = (64 * p.size) / 16;
        g.drawImage(spr, -dest / 2, -dest / 2, dest, dest);
      } else if (p.kind === 'sleepZ') {
        g.font = `800 ${p.size}px "Segoe UI", sans-serif`;
        g.fillStyle = '#e0ecff';
        g.strokeStyle = 'rgba(40, 56, 94, 0.85)';
        g.lineWidth = 3;
        const txt = p.text || 'Z';
        g.strokeText(txt, 0, 0);
        g.fillText(txt, 0, 0);
      }

      g.restore();
    }
  }
}
