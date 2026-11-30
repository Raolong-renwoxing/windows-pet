import type { HandZone, HitRect } from '../core/types.ts';
import type { KeyBadgeEvent, PetPhysics } from '../core/petPhysics.ts';

interface FloatingBadge {
  el: HTMLDivElement;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  lifetime: number;
}

export class KeyboardHud {
  private root: HTMLElement;
  private dockEl: HTMLDivElement;
  private leftPill: HTMLDivElement;
  private centerPill: HTMLDivElement;
  private rightPill: HTMLDivElement;
  private mouseLeftDot: HTMLDivElement;
  private mouseRightDot: HTMLDivElement;
  private statsEl: HTMLDivElement;
  private marqueeTrack: HTMLDivElement;
  private marqueeComet: HTMLDivElement;

  private badges: FloatingBadge[] = [];
  private freeEls: HTMLDivElement[] = [];
  private laneCycle = 0;
  private lastStatsHtml = '';
  private marqueeStyleAccum = 0;

  constructor(root: HTMLElement) {
    this.root = root;

    this.dockEl = document.createElement('div');
    this.dockEl.className = 'mini-hud-dock';

    const keysWrap = document.createElement('div');
    keysWrap.className = 'mini-keys';
    this.leftPill = document.createElement('div');
    this.leftPill.className = 'mini-key-pill left';
    this.centerPill = document.createElement('div');
    this.centerPill.className = 'mini-key-pill center';
    this.rightPill = document.createElement('div');
    this.rightPill.className = 'mini-key-pill right';
    keysWrap.append(this.leftPill, this.centerPill, this.rightPill);

    const mouseWrap = document.createElement('div');
    mouseWrap.className = 'mini-mouse-dots';
    this.mouseLeftDot = document.createElement('div');
    this.mouseLeftDot.className = 'mouse-dot';
    this.mouseRightDot = document.createElement('div');
    this.mouseRightDot.className = 'mouse-dot';
    mouseWrap.append(this.mouseLeftDot, this.mouseRightDot);

    this.statsEl = document.createElement('div');
    this.statsEl.className = 'stats-pill';

    this.marqueeTrack = document.createElement('div');
    this.marqueeTrack.className = 'marquee-track';
    this.marqueeComet = document.createElement('div');
    this.marqueeComet.className = 'marquee-comet';
    this.marqueeTrack.append(this.marqueeComet);

    this.dockEl.append(keysWrap, mouseWrap, this.statsEl, this.marqueeTrack);
    this.root.append(this.dockEl);
  }

  spawnBadge(ev: KeyBadgeEvent): void {
    if (this.badges.length >= 14) {
      const oldest = this.badges.shift()!;
      // Pool the element instead of removing it (avoids createElement/remove GC churn)
      oldest.el.style.opacity = '0';
      this.freeEls.push(oldest.el);
    }
    const el = this.freeEls.pop() ?? this.createBadgeEl();
    el.textContent = ev.label;

    const w = this.root.clientWidth || 360;
    const h = this.root.clientHeight || 440;
    this.laneCycle = (this.laneCycle + 1) % 3;
    const jitter = (this.laneCycle - 1) * 14;

    let baseX = w * 0.5 + jitter;
    let vx = (Math.random() - 0.5) * 20;
    if (ev.hand === 'left') {
      baseX = w * 0.22 + jitter;
      vx = -18 - Math.random() * 14;
    } else if (ev.hand === 'right') {
      baseX = w * 0.78 + jitter;
      vx = 18 + Math.random() * 14;
    }

    const baseY = h * 0.54 + (Math.random() - 0.5) * 16;
    // Position via transform only (left/top stay fixed → compositor-friendly)
    el.style.transform = `translate3d(${baseX.toFixed(1)}px, ${baseY.toFixed(1)}px, 0) translate(-50%, -50%)`;

    this.badges.push({
      el,
      x: baseX,
      y: baseY,
      vx,
      vy: -64 - Math.random() * 18,
      age: 0,
      lifetime: 1.05,
    });
  }

  private createBadgeEl(): HTMLDivElement {
    const el = document.createElement('div');
    el.className = 'key-badge';
    el.style.left = '0';
    el.style.top = '0';
    this.root.append(el);
    return el;
  }

  update(dt: number, physics: PetPhysics, activeZones: Set<HandZone>): void {
    // Spawn pending badges
    if (physics.settings.showKeyBadges) {
      while (physics.pendingKeyBadges.length > 0) {
        const b = physics.pendingKeyBadges.shift()!;
        this.spawnBadge(b);
      }
    } else {
      physics.pendingKeyBadges.length = 0;
    }

    // Update floating badges
    for (let i = this.badges.length - 1; i >= 0; i--) {
      const b = this.badges[i];
      b.age += dt;
      if (b.age >= b.lifetime) {
        // Return the element to the pool (stays in DOM at opacity 0)
        b.el.style.opacity = '0';
        this.freeEls.push(b.el);
        this.badges.splice(i, 1);
        continue;
      }
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.vx *= Math.max(0, 1 - 2.6 * dt);
      b.vy *= Math.max(0, 1 - 1.4 * dt);
      const t = b.age / b.lifetime;
      const alpha = t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85;
      const scale = t < 0.12 ? 0.8 + (t / 0.12) * 0.28 : 1.08 - t * 0.12;
      b.el.style.transform = `translate3d(${b.x.toFixed(1)}px, ${b.y.toFixed(1)}px, 0) translate(-50%, -50%) scale(${scale.toFixed(3)})`;
      b.el.style.opacity = `${Math.max(0, alpha).toFixed(3)}`;
    }

    // Dock visibility
    const showAnyDock = physics.settings.showMiniKeyboard || physics.settings.showStats;
    this.dockEl.classList.toggle('hidden', !showAnyDock);

    const keysWrap = this.leftPill.parentElement!;
    const mouseWrap = this.mouseLeftDot.parentElement!;
    keysWrap.style.display = physics.settings.showMiniKeyboard ? 'flex' : 'none';
    mouseWrap.style.display = physics.settings.showMiniKeyboard ? 'flex' : 'none';
    this.statsEl.style.display = physics.settings.showStats ? 'flex' : 'none';
    this.marqueeTrack.style.display = physics.settings.showMarquee && showAnyDock ? 'block' : 'none';

    if (physics.settings.showMiniKeyboard) {
      this.leftPill.classList.toggle('active', activeZones.has('left'));
      this.centerPill.classList.toggle('active', activeZones.has('center'));
      this.rightPill.classList.toggle('active', activeZones.has('right'));
      this.mouseLeftDot.classList.toggle('active', physics.leftMouseDown);
      this.mouseRightDot.classList.toggle('active', physics.rightMouseDown);
    }

    if (physics.settings.showStats) {
      const en = physics.settings.isEnglish;
      const kpm = physics.kpm;
      const keysLabel = en ? `${physics.todayKeys.toLocaleString()} keys` : `今日 ${physics.todayKeys.toLocaleString()}`;
      const html =
        `<span>${keysLabel}</span>` +
        (kpm > 0 ? `<span class="stats-sep">·</span><span class="stats-kpm">${kpm} KPM</span>` : '');
      // Only touch the DOM when the content actually changed
      if (html !== this.lastStatsHtml) {
        this.lastStatsHtml = html;
        this.statsEl.innerHTML = html;
      }
    }

    if (physics.settings.showMarquee && showAnyDock) {
      // Style writes throttled to ~20Hz (the gradient string + paint are the expensive part)
      this.marqueeStyleAccum += dt;
      if (this.marqueeStyleAccum >= 0.05) {
        this.marqueeStyleAccum = 0;
        const widthPct = 22 + Math.min(34, physics.marqueeBoost.value * 24);
        const leftPct = physics.marqueePhase * (100 + widthPct) - widthPct;
        const hue = Math.round((physics.time * 95 + physics.marqueePhase * 220) % 360);
        this.marqueeComet.style.left = `${leftPct.toFixed(1)}%`;
        this.marqueeComet.style.width = `${widthPct.toFixed(1)}%`;
        this.marqueeComet.style.background = `linear-gradient(90deg, hsla(${hue}, 95%, 65%, 0), hsla(${hue}, 95%, 68%, 0.95), hsla(${(hue + 55) % 360}, 95%, 72%, 1))`;
      }
    } else {
      this.marqueeStyleAccum = 0;
    }
  }

  getHitRect(): HitRect | null {
    if (this.dockEl.classList.contains('hidden')) return null;
    const w = this.root.clientWidth;
    const h = this.root.clientHeight;
    if (!w || !h) return null;
    const r = this.dockEl.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    return {
      x: Math.max(0, r.left / w),
      y: Math.max(0, r.top / h),
      w: Math.min(1, r.width / w),
      h: Math.min(1, r.height / h),
      zone: 'hud',
    };
  }
}
