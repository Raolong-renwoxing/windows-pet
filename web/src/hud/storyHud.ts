import {
  isDuoModel,
  type CharacterModelId,
  type DuoChoreoId,
  type HitRect,
  type StoryClipId,
  type StoryFrequencyMode,
} from '../core/types.ts';
import {
  CLIP_CATALOG,
  DUO_CHOREO_CATALOG,
  type PersonaId,
  type StoryProgressState,
  type StoryViewState,
} from '../story/storyTypes.ts';
import type { StoryEngine } from '../story/storyEngine.ts';

export interface StoryHudCallbacks {
  onChoose?: (choiceId: string) => void;
  onAdvance?: () => void;
  onClose?: () => void;
  onStartEpisode: (episodeId: string) => void;
  onPlayClip: (clipId: StoryClipId, target?: PersonaId | 'both') => void;
  onPlayDuoChoreo: (duoId: DuoChoreoId) => void;
  onChangeFrequency: (freq: StoryFrequencyMode) => void;
  onTriggerRandom: () => void;
  onStopClip: () => void;
  onLayoutChange: () => void;
}

export class StoryHud {
  private root: HTMLElement;
  private callbacks: StoryHudCallbacks;
  private bubbleEl: HTMLDivElement;
  private bubbleSpeakerEl: HTMLSpanElement;
  private bubbleTextEl: HTMLSpanElement;

  private drawerEl: HTMLDivElement;
  private tabEpisodesBtn: HTMLButtonElement;
  private tabClipsBtn: HTMLButtonElement;
  private tabDuoBtn: HTMLButtonElement;
  private drawerCloseBtn: HTMLButtonElement;
  private bondBarFill: HTMLDivElement;
  private bondSummaryEl: HTMLDivElement;
  private drawerBodyEl: HTMLDivElement;

  private currentView: StoryViewState | null = null;
  private drawerOpen = false;
  private activeTab: 'episodes' | 'clips' | 'duo' = 'episodes';
  private isEnglish = false;
  private activeModel: CharacterModelId = 'chao_real';
  private frequency: StoryFrequencyMode = 'normal';
  private flipHorizontal = false;
  private soloTarget: PersonaId | 'both' = 'chaochao';

  private fullText = '';
  private revealedFloat = 0;
  private revealedCount = 0;
  private activeClipId: StoryClipId | null = null;
  private lastEngine: StoryEngine | null = null;

  constructor(root: HTMLElement, callbacks: StoryHudCallbacks) {
    this.root = root;
    this.callbacks = callbacks;

    // 1. Lightweight Click-Through Floating Speech Bubble (only shown during dialogue)
    this.bubbleEl = document.createElement('div');
    this.bubbleEl.className = 'pet-speech-bubble pos-center';

    this.bubbleSpeakerEl = document.createElement('span');
    this.bubbleSpeakerEl.className = 'bubble-speaker';
    this.bubbleTextEl = document.createElement('span');
    this.bubbleTextEl.className = 'bubble-text';

    this.bubbleEl.append(this.bubbleSpeakerEl, this.bubbleTextEl);

    // 2. Opt-in Story Book, Solo Actions & Duo Choreography Drawer (Tray / Debug Menu Only)
    this.drawerEl = document.createElement('div');
    this.drawerEl.className = 'story-drawer hidden';

    const drawerTop = document.createElement('div');
    drawerTop.className = 'story-drawer-top';

    const tabs = document.createElement('div');
    tabs.className = 'story-tabs';
    this.tabEpisodesBtn = document.createElement('button');
    this.tabEpisodesBtn.type = 'button';
    this.tabEpisodesBtn.className = 'story-tab-btn active';
    this.tabEpisodesBtn.onclick = (e) => {
      e.stopPropagation();
      this.activeTab = 'episodes';
      this.syncTabs();
    };
    this.tabClipsBtn = document.createElement('button');
    this.tabClipsBtn.type = 'button';
    this.tabClipsBtn.className = 'story-tab-btn';
    this.tabClipsBtn.onclick = (e) => {
      e.stopPropagation();
      this.activeTab = 'clips';
      this.syncTabs();
    };
    this.tabDuoBtn = document.createElement('button');
    this.tabDuoBtn.type = 'button';
    this.tabDuoBtn.className = 'story-tab-btn';
    this.tabDuoBtn.onclick = (e) => {
      e.stopPropagation();
      this.activeTab = 'duo';
      this.syncTabs();
    };
    tabs.append(this.tabEpisodesBtn, this.tabClipsBtn, this.tabDuoBtn);

    this.drawerCloseBtn = document.createElement('button');
    this.drawerCloseBtn.type = 'button';
    this.drawerCloseBtn.className = 'story-icon-btn';
    this.drawerCloseBtn.textContent = '✕';
    this.drawerCloseBtn.onclick = (e) => {
      e.stopPropagation();
      this.closeDrawer();
    };
    drawerTop.append(tabs, this.drawerCloseBtn);

    const bondWrap = document.createElement('div');
    bondWrap.className = 'story-bond-meter';
    this.bondSummaryEl = document.createElement('div');
    this.bondSummaryEl.className = 'story-bond-summary';
    const barBg = document.createElement('div');
    barBg.className = 'story-bond-bar-bg';
    this.bondBarFill = document.createElement('div');
    this.bondBarFill.className = 'story-bond-bar-fill';
    barBg.append(this.bondBarFill);
    bondWrap.append(this.bondSummaryEl, barBg);

    this.drawerBodyEl = document.createElement('div');
    this.drawerBodyEl.className = 'story-drawer-body';

    this.drawerEl.append(drawerTop, bondWrap, this.drawerBodyEl);
    this.root.append(this.bubbleEl, this.drawerEl);
  }

  isCardOpen(): boolean {
    return this.currentView !== null && !this.drawerOpen;
  }

  isBubbleVisible(): boolean {
    return this.currentView !== null;
  }

  syncContext(
    engine: StoryEngine,
    model: CharacterModelId,
    isEnglish: boolean,
    frequency: StoryFrequencyMode = this.frequency,
    flipHorizontal = this.flipHorizontal
  ): void {
    this.lastEngine = engine;
    this.activeModel = model;
    this.isEnglish = isEnglish;
    this.frequency = frequency;
    this.flipHorizontal = flipHorizontal;
    this.tabEpisodesBtn.textContent = isEnglish ? '📖 Stories' : '📖 小剧场';
    this.tabClipsBtn.textContent = isEnglish ? '🕺 Solo' : '🕺 单人动作';
    this.tabDuoBtn.textContent = isEnglish ? '👥 Duo' : '👥 双人联动';
    if (this.currentView) {
      this.renderBubble(this.currentView);
    }
    if (this.drawerOpen) {
      this.renderDrawer();
    }
  }

  showView(
    view: StoryViewState,
    engine: StoryEngine,
    model: CharacterModelId,
    isEnglish: boolean,
    frequency: StoryFrequencyMode = this.frequency,
    flipHorizontal = this.flipHorizontal
  ): void {
    this.lastEngine = engine;
    this.activeModel = model;
    this.isEnglish = isEnglish;
    this.frequency = frequency;
    this.flipHorizontal = flipHorizontal;
    this.currentView = view;
    this.drawerOpen = false;
    this.drawerEl.classList.add('hidden');
    this.fullText = isEnglish ? view.node.text.en : view.node.text.zh;
    this.revealedFloat = 0;
    this.revealedCount = 0;
    this.renderBubble(view);
    this.callbacks.onLayoutChange();
  }

  hideCard(): void {
    this.currentView = null;
    this.bubbleEl.classList.remove('visible');
    this.callbacks.onLayoutChange();
  }

  openDrawer(
    engine: StoryEngine,
    model: CharacterModelId,
    isEnglish: boolean,
    tab: 'episodes' | 'clips' | 'duo' = 'episodes',
    frequency: StoryFrequencyMode = this.frequency,
    flipHorizontal = this.flipHorizontal
  ): void {
    this.lastEngine = engine;
    this.activeModel = model;
    this.isEnglish = isEnglish;
    this.frequency = frequency;
    this.flipHorizontal = flipHorizontal;
    this.activeTab = tab;
    this.drawerOpen = true;
    this.bubbleEl.classList.remove('visible');
    this.drawerEl.classList.remove('hidden');
    this.syncContext(engine, model, isEnglish, frequency, flipHorizontal);
    this.syncTabs();
    this.callbacks.onLayoutChange();
  }

  closeDrawer(): void {
    this.drawerOpen = false;
    this.drawerEl.classList.add('hidden');
    if (this.currentView) {
      this.renderBubble(this.currentView);
    }
    this.callbacks.onLayoutChange();
  }

  toggleDrawer(): void {
    if (!this.lastEngine) return;
    if (this.drawerOpen) {
      this.closeDrawer();
    } else {
      this.openDrawer(this.lastEngine, this.activeModel, this.isEnglish, this.activeTab, this.frequency, this.flipHorizontal);
    }
  }

  setActiveClip(clipId: StoryClipId | null): void {
    if (this.activeClipId === clipId) return;
    this.activeClipId = clipId;
    if (this.drawerOpen && this.activeTab === 'clips') {
      this.renderDrawer();
    }
  }

  isAnimating(): boolean {
    return this.currentView !== null && this.revealedCount < this.fullText.length;
  }

  update(dt: number): void {
    if (!this.currentView || this.drawerOpen) return;
    if (this.revealedCount < this.fullText.length) {
      this.revealedFloat += dt * 42;
      const nextCount = Math.min(this.fullText.length, Math.floor(this.revealedFloat));
      if (nextCount !== this.revealedCount) {
        this.revealedCount = nextCount;
        this.bubbleTextEl.textContent = this.fullText.slice(0, this.revealedCount);
      }
    }
  }

  private resolveBubbleSlot(view: StoryViewState): 'left' | 'right' | 'center' {
    if (!isDuoModel(this.activeModel)) {
      return 'center';
    }
    let logical: 'left' | 'right' | 'center' = 'center';
    if (view.node.speaker === 'chaochao') {
      logical = 'left';
    } else if (view.node.speaker === 'jingjing') {
      logical = 'right';
    } else if (view.node.speaker === 'self') {
      logical = view.persona === 'chaochao' ? 'left' : 'right';
    }
    if (this.flipHorizontal && logical !== 'center') {
      return logical === 'left' ? 'right' : 'left';
    }
    return logical;
  }

  private resolveSpeakerTheme(view: StoryViewState): { label: string; tone: string } {
    const en = this.isEnglish;
    const isChao = view.persona === 'chaochao';
    const chaoName = en ? 'Chaochao' : '超超';
    const jingName = en ? 'Jingjing' : '静静';

    if (view.node.speaker === 'both') {
      return { label: en ? 'Chao & Jing' : '超超 & 静静', tone: 'both' };
    }
    if (view.node.speaker === 'chaochao') {
      return { label: chaoName, tone: 'chaochao' };
    }
    if (view.node.speaker === 'jingjing') {
      return { label: jingName, tone: 'jingjing' };
    }
    if (view.node.speaker === 'partner_cameo') {
      return {
        label: isChao ? (en ? '💬 Jingjing' : '💬 静静') : (en ? '💬 Chaochao' : '💬 超超'),
        tone: 'cameo',
      };
    }
    if (view.node.speaker === 'narrator') {
      return { label: en ? 'Desk' : '桌角', tone: 'narrator' };
    }
    return { label: isChao ? chaoName : jingName, tone: view.persona };
  }

  private renderBubble(view: StoryViewState): void {
    const { label, tone } = this.resolveSpeakerTheme(view);
    const slot = this.resolveBubbleSlot(view);
    const show = !this.drawerOpen;

    this.bubbleSpeakerEl.textContent = label;
    this.bubbleSpeakerEl.className = `bubble-speaker ${tone}`;
    this.bubbleEl.className = `pet-speech-bubble pos-${slot} speaker-${tone}${show ? ' visible' : ''}`;

    this.fullText = this.isEnglish ? view.node.text.en : view.node.text.zh;
    this.bubbleTextEl.textContent = this.fullText.slice(0, this.revealedCount);
  }

  private syncTabs(): void {
    this.tabEpisodesBtn.classList.toggle('active', this.activeTab === 'episodes');
    this.tabClipsBtn.classList.toggle('active', this.activeTab === 'clips');
    this.tabDuoBtn.classList.toggle('active', this.activeTab === 'duo');
    this.renderDrawer();
  }

  private renderDrawer(): void {
    if (!this.lastEngine) return;
    const en = this.isEnglish;
    const bond = this.lastEngine.getBondLevel();
    const prog: StoryProgressState = this.lastEngine.progress;
    const unlockedCount = Object.keys(prog.unlockedEndings).length;
    const cov = this.lastEngine.getCoverageStats(this.activeModel);

    this.bondSummaryEl.textContent = en
      ? `Lv.${bond.level} ${bond.title.en} · Coverage ${cov.seen}/${cov.total} (${cov.percent}%) · ${unlockedCount} endings`
      : `Lv.${bond.level} ${bond.title.zh} · 全场景 ${cov.seen}/${cov.total} (${cov.percent}%) · ${unlockedCount} 结局`;
    this.bondBarFill.style.width = `${Math.round(bond.progress * 100)}%`;

    this.drawerBodyEl.innerHTML = '';

    if (this.activeTab === 'episodes') {
      const freqRow = document.createElement('div');
      freqRow.className = 'story-freq-row';
      const freqDefs: Array<[StoryFrequencyMode, string, string]> = [
        ['lively', '活跃', 'Lively'],
        ['normal', '标准', 'Normal'],
        ['quiet', '安静', 'Quiet'],
      ];
      for (const [mode, zh, enLbl] of freqDefs) {
        const fb = document.createElement('button');
        fb.type = 'button';
        fb.className = 'story-freq-btn' + (this.frequency === mode ? ' active' : '');
        fb.textContent = en ? enLbl : zh;
        fb.onclick = (e) => {
          e.stopPropagation();
          this.frequency = mode;
          this.callbacks.onChangeFrequency(mode);
          this.renderDrawer();
        };
        freqRow.append(fb);
      }
      const randBtn = document.createElement('button');
      randBtn.type = 'button';
      randBtn.className = 'story-freq-btn random';
      randBtn.textContent = en ? '🎲 Random' : '🎲 随机一场';
      randBtn.onclick = (e) => {
        e.stopPropagation();
        this.closeDrawer();
        this.callbacks.onTriggerRandom();
      };
      freqRow.append(randBtn);
      this.drawerBodyEl.append(freqRow);

      const list = this.lastEngine.getEpisodesForPersona(this.activeModel);
      const completed = new Set(prog.completedEpisodes);
      for (const ep of list) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'story-episode-item';
        const isDone = completed.has(ep.id);
        const top = document.createElement('div');
        top.className = 'story-ep-top';
        const title = document.createElement('span');
        title.className = 'story-ep-title';
        title.textContent = `${isDone ? '✅ ' : '✨ '}${en ? ep.title.en : ep.title.zh}`;
        const badge = document.createElement('span');
        badge.className = 'story-ep-persona';
        badge.textContent = ep.mode === 'duo'
          ? (en ? '👥 Duo' : '👥 双人')
          : ep.personas.length === 2
            ? (en ? 'Shared' : '通用')
            : ep.personas[0] === 'chaochao'
              ? (en ? 'Chao' : '超超')
              : (en ? 'Jing' : '静静');
        top.append(title, badge);

        const sub = document.createElement('div');
        sub.className = 'story-ep-sub';
        sub.textContent = en ? ep.subtitle.en : ep.subtitle.zh;

        item.append(top, sub);
        item.onclick = (e) => {
          e.stopPropagation();
          this.closeDrawer();
          this.callbacks.onStartEpisode(ep.id);
        };
        this.drawerBodyEl.append(item);
      }
    } else if (this.activeTab === 'clips') {
      if (isDuoModel(this.activeModel)) {
        const targetRow = document.createElement('div');
        targetRow.className = 'story-target-row';
        const targets: Array<[PersonaId | 'both', string, string]> = [
          ['chaochao', '只看超超', 'Chao Only'],
          ['jingjing', '只看静静', 'Jing Only'],
          ['both', '双人同跳', 'Both'],
        ];
        for (const [tKey, zh, enLbl] of targets) {
          const tb = document.createElement('button');
          tb.type = 'button';
          tb.className = 'story-target-btn' + (this.soloTarget === tKey ? ' active' : '');
          tb.textContent = en ? enLbl : zh;
          tb.onclick = (e) => {
            e.stopPropagation();
            this.soloTarget = tKey;
            this.renderDrawer();
          };
          targetRow.append(tb);
        }
        this.drawerBodyEl.append(targetRow);
      }

      const grid = document.createElement('div');
      grid.className = 'story-clip-grid';
      const duo = isDuoModel(this.activeModel);
      for (const clip of CLIP_CATALOG) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'story-clip-btn';
        if (this.activeClipId === clip.id) {
          btn.classList.add('active');
        }
        btn.textContent = `${clip.icon} ${en ? clip.title.en : clip.title.zh}`;
        btn.onclick = (e) => {
          e.stopPropagation();
          this.closeDrawer();
          if (this.activeClipId === clip.id) {
            this.callbacks.onStopClip();
          } else {
            this.callbacks.onPlayClip(clip.id, duo ? this.soloTarget : undefined);
          }
        };
        grid.append(btn);
      }
      this.drawerBodyEl.append(grid);
    } else {
      const duoList = document.createElement('div');
      duoList.className = 'story-duo-list';
      for (const spec of DUO_CHOREO_CATALOG) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'story-episode-item';
        const top = document.createElement('div');
        top.className = 'story-ep-top';
        const title = document.createElement('span');
        title.className = 'story-ep-title';
        title.textContent = `${spec.icon} ${en ? spec.title.en : spec.title.zh}`;
        const tag = document.createElement('span');
        tag.className = 'story-ep-persona';
        tag.textContent = en ? 'Duo Sync' : '双人编排';
        top.append(title, tag);

        const sub = document.createElement('div');
        sub.className = 'story-ep-sub';
        sub.textContent = en ? spec.subtitle.en : spec.subtitle.zh;

        item.append(top, sub);
        item.onclick = (e) => {
          e.stopPropagation();
          this.closeDrawer();
          this.callbacks.onPlayDuoChoreo(spec.id);
        };
        duoList.append(item);
      }
      this.drawerBodyEl.append(duoList);
    }
  }

  getHitRects(): HitRect[] {
    if (this.drawerEl.classList.contains('hidden')) return [];
    const w = this.root.clientWidth;
    const h = this.root.clientHeight;
    if (!w || !h) return [];

    const r = this.drawerEl.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return [];
    return [
      {
        x: Math.max(0, r.left / w),
        y: Math.max(0, r.top / h),
        w: Math.min(1, r.width / w),
        h: Math.min(1, r.height / h),
        zone: 'story',
      },
    ];
  }
}
