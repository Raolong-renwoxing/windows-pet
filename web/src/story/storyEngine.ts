import {
  isDuoModel,
  type CharacterModelId,
  type DuoChoreoId,
  type StoryClipId,
  type StoryFrequencyMode,
} from '../core/types.ts';
import {
  AMBIENT_QUIPS,
  SPONTANEOUS_CLIP_QUIPS,
  SPONTANEOUS_DUO_QUIPS,
  STORY_EPISODES,
} from './episodes.ts';
import { personaForModelId, StoryScheduler } from './storyScheduler.ts';
import type {
  BondLevelInfo,
  LocalizedText,
  PersonaId,
  StoryActionCommand,
  StoryCoverageStats,
  StoryEpisode,
  StoryNode,
  StoryProgressState,
  StoryTriggerContext,
  StoryViewState,
} from './storyTypes.ts';
import { getClipCatalogEntry, getDuoChoreoSpec } from './storyTypes.ts';

const STORAGE_KEY = 'jingjing_pet_story_v1';
const EVENT_COOLDOWN_MS = 120_000;
const KEY_MILESTONES = [500, 2000, 5000, 10000];
const PET_MILESTONES = [5, 20, 50];

const BOND_TITLES: Array<{ minXp: number; title: LocalizedText }> = [
  { minXp: 0, title: { zh: '初遇工友', en: 'Desk Rookie' } },
  { minXp: 35, title: { zh: '摸鱼搭子', en: 'Break Buddy' } },
  { minXp: 90, title: { zh: '救场战友', en: 'Clutch Ally' } },
  { minXp: 170, title: { zh: '神仙搭档', en: 'Dream Duo' } },
  { minXp: 280, title: { zh: '终极工位传奇', en: 'Office Legend' } },
];

export function personaForModel(model: CharacterModelId): PersonaId {
  return personaForModelId(model);
}

function createEmptyProgress(): StoryProgressState {
  return {
    version: 1,
    bondXp: 0,
    completedEpisodes: [],
    unlockedEndings: {},
    flags: [],
    lastAutoTriggerMs: 0,
    lastGreetingDay: '',
    triggeredKeyMilestones: [],
    triggeredPetMilestones: [],
    scenarioPlayCounts: {},
    recentScenarioIds: [],
  };
}

export class StoryEngine {
  progress: StoryProgressState = createEmptyProgress();
  scheduler: StoryScheduler;
  private activeEpisode: StoryEpisode | null = null;
  private activeNode: StoryNode | null = null;
  private activePersona: PersonaId = 'chaochao';
  private activeIsDuo = false;
  private activeQuipView: StoryViewState | null = null;
  private lastTodayKeys = 0;
  private quipIndex = 0;
  private randomSeed = 0;
  private autoAdvanceRemainingSec = 0;
  private rng: () => number;
  private onSave?: (stateJson: string) => void;

  constructor(opts: { onSave?: (stateJson: string) => void; rng?: () => number } = {}) {
    this.onSave = opts.onSave;
    this.rng = opts.rng ?? Math.random;
    this.scheduler = new StoryScheduler(this.rng);
  }

  setSaveCallback(cb: (stateJson: string) => void): void {
    this.onSave = cb;
  }

  loadProgress(rawJson?: string): void {
    let source = rawJson;
    if (!source && typeof localStorage !== 'undefined') {
      try {
        source = localStorage.getItem(STORAGE_KEY) || undefined;
      } catch {
        // Ignore restricted storage
      }
    }
    if (!source) {
      this.progress = createEmptyProgress();
      return;
    }
    try {
      const parsed = JSON.parse(source) as Partial<StoryProgressState>;
      const base = createEmptyProgress();
      const counts: Record<string, number> = {};
      if (parsed.scenarioPlayCounts && typeof parsed.scenarioPlayCounts === 'object') {
        for (const [k, v] of Object.entries(parsed.scenarioPlayCounts)) {
          if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
            counts[k] = Math.floor(v);
          }
        }
      }
      this.progress = {
        version: 1,
        bondXp: typeof parsed.bondXp === 'number' && Number.isFinite(parsed.bondXp) ? Math.max(0, Math.floor(parsed.bondXp)) : 0,
        completedEpisodes: Array.isArray(parsed.completedEpisodes) ? parsed.completedEpisodes.filter((s) => typeof s === 'string') : [],
        unlockedEndings: parsed.unlockedEndings && typeof parsed.unlockedEndings === 'object' ? { ...parsed.unlockedEndings } : {},
        flags: Array.isArray(parsed.flags) ? parsed.flags.filter((s) => typeof s === 'string') : [],
        lastAutoTriggerMs: typeof parsed.lastAutoTriggerMs === 'number' ? parsed.lastAutoTriggerMs : 0,
        lastGreetingDay: typeof parsed.lastGreetingDay === 'string' ? parsed.lastGreetingDay : '',
        triggeredKeyMilestones: Array.isArray(parsed.triggeredKeyMilestones)
          ? parsed.triggeredKeyMilestones.filter((n) => typeof n === 'number')
          : base.triggeredKeyMilestones,
        triggeredPetMilestones: Array.isArray(parsed.triggeredPetMilestones)
          ? parsed.triggeredPetMilestones.filter((n) => typeof n === 'number')
          : base.triggeredPetMilestones,
        lastModelPersona: parsed.lastModelPersona === 'chaochao' || parsed.lastModelPersona === 'jingjing'
          ? parsed.lastModelPersona
          : undefined,
        scenarioPlayCounts: counts,
        recentScenarioIds: Array.isArray(parsed.recentScenarioIds)
          ? parsed.recentScenarioIds.filter((s) => typeof s === 'string').slice(-8)
          : [],
      };
    } catch {
      this.progress = createEmptyProgress();
    }
  }

  serializeProgress(): string {
    return JSON.stringify(this.progress);
  }

  private persist(): void {
    const json = this.serializeProgress();
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(STORAGE_KEY, json);
      } catch {
        // Ignore storage errors
      }
    }
    this.onSave?.(json);
  }

  resetProgress(): void {
    this.progress = createEmptyProgress();
    this.activeEpisode = null;
    this.activeNode = null;
    this.activeQuipView = null;
    this.autoAdvanceRemainingSec = 0;
    this.persist();
  }

  getBondLevel(): BondLevelInfo {
    const xp = this.progress.bondXp;
    let lvlIdx = 0;
    for (let i = 0; i < BOND_TITLES.length; i++) {
      if (xp >= BOND_TITLES[i].minXp) lvlIdx = i;
    }
    const curMin = BOND_TITLES[lvlIdx].minXp;
    const nextMin = lvlIdx + 1 < BOND_TITLES.length ? BOND_TITLES[lvlIdx + 1].minXp : curMin + 120;
    const span = Math.max(1, nextMin - curMin);
    const progress = lvlIdx + 1 >= BOND_TITLES.length ? 1 : Math.max(0, Math.min(1, (xp - curMin) / span));
    return {
      level: lvlIdx + 1,
      title: BOND_TITLES[lvlIdx].title,
      xp,
      nextLevelXp: nextMin,
      progress,
    };
  }

  getCoverageStats(model: CharacterModelId): StoryCoverageStats {
    return this.scheduler.getCoverageStats(model, this.progress);
  }

  onFrequencyChange(nowMs: number, freqMode: StoryFrequencyMode): void {
    this.scheduler.onFrequencyChanged(nowMs, freqMode);
  }

  recordExternalClip(clipId: StoryClipId): void {
    this.scheduler.recordPlayed(`clip:${clipId}`, this.progress);
    this.persist();
  }

  recordExternalDuoChoreo(duoId: DuoChoreoId): void {
    this.scheduler.recordPlayed(`duo:${duoId}`, this.progress);
    this.persist();
  }

  isOpen(): boolean {
    return this.activeNode !== null || this.activeQuipView !== null;
  }

  dismissSpontaneousIfOpen(): boolean {
    if (!this.isOpen()) return false;
    this.activeEpisode = null;
    this.activeNode = null;
    this.activeQuipView = null;
    this.autoAdvanceRemainingSec = 0;
    return true;
  }

  private computeBubbleDurationSec(text: LocalizedText, clipDurationSec?: number): number {
    const len = Math.max(text.zh.length, Math.round(text.en.length * 0.55));
    const readingSec = Math.max(3.0, Math.min(5.2, 2.2 + len * 0.06));
    if (typeof clipDurationSec === 'number' && clipDurationSec > 0) {
      return Math.min(5.8, Math.max(readingSec, Math.min(clipDurationSec, 5.2)));
    }
    return readingSec;
  }

  private pickAutoChoice(episode: StoryEpisode, node: StoryNode): string | null {
    const choices = node.choices;
    if (!choices || choices.length === 0) return null;
    const unvisited = choices.filter((c) => !this.progress.unlockedEndings[`${episode.id}:${c.nextNodeId}`]);
    const pool = unvisited.length > 0 ? unvisited : choices;
    const picked = pool[Math.floor(this.rng() * pool.length) % pool.length];
    return picked.id;
  }

  stepAutoPlay(dt: number): StoryActionCommand | null {
    if (!this.isOpen()) return null;
    this.autoAdvanceRemainingSec -= Math.max(0, dt);
    if (this.autoAdvanceRemainingSec > 0) return null;

    if (this.activeEpisode && this.activeNode?.choices && this.activeNode.choices.length > 0) {
      const choiceId = this.pickAutoChoice(this.activeEpisode, this.activeNode);
      if (choiceId) {
        return this.choose(choiceId);
      }
    }
    return this.advance();
  }

  getEpisodesForPersona(model: CharacterModelId): StoryEpisode[] {
    const duo = isDuoModel(model);
    const persona = personaForModel(model);
    return [...STORY_EPISODES].sort((a, b) => {
      if (duo) {
        const aDuo = a.mode === 'duo' ? 0 : 1;
        const bDuo = b.mode === 'duo' ? 0 : 1;
        return aDuo - bDuo;
      }
      const aSolo = a.mode === 'duo' ? 2 : a.personas.includes(persona) ? 0 : 1;
      const bSolo = b.mode === 'duo' ? 2 : b.personas.includes(persona) ? 0 : 1;
      return aSolo - bSolo;
    });
  }

  private resolveTokens(text: LocalizedText): LocalizedText {
    const flags = new Set(this.progress.flags);
    let drinkZh = '快乐水';
    let drinkEn = 'refreshments';
    if (flags.has('drink_coffee')) {
      drinkZh = '冰美式';
      drinkEn = 'iced coffee';
    } else if (flags.has('drink_milktea')) {
      drinkZh = '三分糖奶茶';
      drinkEn = 'boba milk tea';
    } else if (flags.has('drink_tea')) {
      drinkZh = '热乌龙茶';
      drinkEn = 'hot oolong tea';
    }
    const keysStr = this.lastTodayKeys.toLocaleString();
    return {
      zh: text.zh.replace(/\{todayKeys\}/g, keysStr).replace(/\{drink\}/g, drinkZh),
      en: text.en.replace(/\{todayKeys\}/g, keysStr).replace(/\{drink\}/g, drinkEn),
    };
  }

  private buildNodeCommand(episode: StoryEpisode, node: StoryNode, persona: PersonaId, isDuoMode: boolean): StoryActionCommand {
    const resolvedNode: StoryNode = {
      ...node,
      text: this.resolveTokens(node.text),
      choices: node.choices?.map((c) => ({ ...c, label: this.resolveTokens(c.label) })),
    };
    const isEnding = Boolean(node.endingTitle) || (!node.nextNodeId && (!node.choices || node.choices.length === 0));

    if (isEnding) {
      let dirty = false;
      if (!this.progress.completedEpisodes.includes(episode.id)) {
        this.progress.completedEpisodes.push(episode.id);
        dirty = true;
      }
      const endingKey = `${episode.id}:${node.id}`;
      if (!this.progress.unlockedEndings[endingKey]) {
        this.progress.unlockedEndings[endingKey] = node.endingTitle?.zh || node.id;
        dirty = true;
      }
      if (node.bondBonus && node.bondBonus > 0) {
        this.progress.bondXp += node.bondBonus;
        dirty = true;
      }
      if (dirty) this.persist();
    }

    let clipDur = node.clipDurationSec;
    if (node.duoChoreo) {
      const spec = getDuoChoreoSpec(node.duoChoreo);
      clipDur = Math.max(clipDur ?? 0, spec.chao.durationSec, spec.jing.durationSec);
    }
    this.autoAdvanceRemainingSec = this.computeBubbleDurationSec(resolvedNode.text, clipDur);

    return {
      kind: 'story',
      view: {
        episodeId: episode.id,
        episodeTitle: episode.title,
        node: resolvedNode,
        persona,
        isDuoMode,
        bond: this.getBondLevel(),
        isEnding,
        endingTitle: node.endingTitle,
      },
      clip: node.clip,
      clipDurationSec: node.clipDurationSec,
      clipTarget: node.clipTarget,
      duoChoreo: node.duoChoreo,
      actorFacing: node.actorFacing,
      emote: node.emote,
      expression: node.expression,
      particles: node.particles,
      interruptible: true,
    };
  }

  startEpisode(episodeId: string, model: CharacterModelId, overridePersona?: PersonaId): StoryActionCommand | null {
    const ep = STORY_EPISODES.find((e) => e.id === episodeId);
    if (!ep) return null;
    const startNode = ep.nodes[ep.startNodeId];
    if (!startNode) return null;

    this.activeQuipView = null;
    this.activeEpisode = ep;
    this.activeNode = startNode;
    this.activeIsDuo = isDuoModel(model);
    this.activePersona = overridePersona ?? personaForModel(model);
    this.scheduler.recordPlayed(`ep:${ep.id}`, this.progress);
    this.persist();
    return this.buildNodeCommand(ep, startNode, this.activePersona, this.activeIsDuo);
  }

  startRandomEpisode(model: CharacterModelId, preferredPersona?: PersonaId): StoryActionCommand | null {
    const duo = isDuoModel(model);
    const persona = preferredPersona ?? personaForModel(model);
    const matching = duo
      ? STORY_EPISODES.filter((e) => e.mode === 'duo' || e.personas.includes(persona))
      : STORY_EPISODES.filter((e) => e.mode !== 'duo' && e.personas.includes(persona));
    const unplayed = matching.filter((e) => !this.progress.completedEpisodes.includes(e.id));
    const pool = unplayed.length > 0 ? unplayed : matching;
    if (pool.length === 0) return null;
    const picked = pool[this.randomSeed % pool.length];
    this.randomSeed += 1;
    return this.startEpisode(picked.id, model, persona);
  }

  startDuoChoreoSkit(duoId: DuoChoreoId, model: CharacterModelId, spontaneous = true): StoryActionCommand {
    const spec = getDuoChoreoSpec(duoId);
    const rawText = SPONTANEOUS_DUO_QUIPS[duoId];
    const text = this.resolveTokens(rawText);
    const node: StoryNode = {
      id: `duo_skit_${duoId}`,
      speaker: 'both',
      text,
      duoChoreo: duoId,
    };
    const view: StoryViewState = {
      episodeId: `__duo_${duoId}__`,
      episodeTitle: spec.title,
      node,
      persona: personaForModel(model),
      isDuoMode: isDuoModel(model),
      bond: this.getBondLevel(),
      isEnding: false,
      isQuip: true,
      isSpontaneousQuip: spontaneous,
    };
    this.activeEpisode = null;
    this.activeNode = null;
    this.activeQuipView = view;
    this.autoAdvanceRemainingSec = this.computeBubbleDurationSec(text, Math.max(spec.chao.durationSec, spec.jing.durationSec));
    this.scheduler.recordPlayed(`duo:${duoId}`, this.progress);
    this.persist();
    return {
      kind: 'quip',
      view,
      duoChoreo: duoId,
      interruptible: spontaneous,
    };
  }

  startSoloClipSkit(
    clipId: StoryClipId,
    model: CharacterModelId,
    targetPersona?: PersonaId,
    spontaneous = true
  ): StoryActionCommand {
    const meta = getClipCatalogEntry(clipId);
    const persona = targetPersona ?? (isDuoModel(model) ? (this.randomSeed % 2 === 0 ? 'chaochao' : 'jingjing') : personaForModel(model));
    this.randomSeed += 1;
    const text = this.resolveTokens(SPONTANEOUS_CLIP_QUIPS[clipId]);
    const node: StoryNode = {
      id: `clip_skit_${clipId}`,
      speaker: persona,
      text,
      clip: clipId,
      clipDurationSec: meta.previewDurationSec,
      clipTarget: persona,
    };
    const view: StoryViewState = {
      episodeId: `__clip_${clipId}__`,
      episodeTitle: meta.title,
      node,
      persona,
      isDuoMode: isDuoModel(model),
      bond: this.getBondLevel(),
      isEnding: false,
      isQuip: true,
      isSpontaneousQuip: spontaneous,
    };
    this.activeEpisode = null;
    this.activeNode = null;
    this.activeQuipView = view;
    this.autoAdvanceRemainingSec = this.computeBubbleDurationSec(text, meta.previewDurationSec);
    this.scheduler.recordPlayed(`clip:${clipId}`, this.progress);
    this.persist();
    return {
      kind: 'quip',
      view,
      clip: clipId,
      clipDurationSec: meta.previewDurationSec,
      clipTarget: persona,
      interruptible: spontaneous,
    };
  }

  triggerQuip(model: CharacterModelId, preferredPersona?: PersonaId): StoryActionCommand {
    const persona = preferredPersona ?? personaForModel(model);
    const list = AMBIENT_QUIPS[persona];
    const quip = list[this.quipIndex % list.length];
    this.quipIndex += 1;
    const resolvedText = this.resolveTokens(quip.text);
    const node: StoryNode = {
      id: `quip_${this.quipIndex}`,
      speaker: persona,
      text: resolvedText,
      clip: quip.clip,
      clipDurationSec: quip.clipDurationSec,
      clipTarget: persona,
      emote: quip.emote,
      expression: quip.expression,
      particles: quip.particles,
    };
    const view: StoryViewState = {
      episodeId: '__quip__',
      episodeTitle: persona === 'chaochao' ? { zh: '超超碎碎念', en: 'Chaochao Quip' } : { zh: '静静悄悄话', en: 'Jingjing Quip' },
      node,
      persona,
      isDuoMode: isDuoModel(model),
      bond: this.getBondLevel(),
      isEnding: false,
      isQuip: true,
      isSpontaneousQuip: true,
    };
    this.activeEpisode = null;
    this.activeNode = null;
    this.activeQuipView = view;
    this.autoAdvanceRemainingSec = this.computeBubbleDurationSec(resolvedText, quip.clipDurationSec);
    return {
      kind: 'quip',
      view,
      clip: quip.clip,
      clipDurationSec: quip.clipDurationSec,
      clipTarget: persona,
      emote: quip.emote,
      expression: quip.expression,
      particles: quip.particles,
      interruptible: true,
    };
  }

  triggerRandomScenario(
    model: CharacterModelId,
    opts: { nowMs?: number; hour?: number; kpm?: number; wokeFromSleep?: boolean; petCount?: number; freqMode?: StoryFrequencyMode } = {}
  ): StoryActionCommand | null {
    const nowMs = opts.nowMs ?? Date.now();
    const hour = opts.hour ?? new Date(nowMs).getHours();
    const picked = this.scheduler.pickNextScenario(
      {
        model,
        hour,
        kpm: opts.kpm ?? 0,
        wokeFromSleep: opts.wokeFromSleep ?? false,
        petCount: opts.petCount ?? 0,
      },
      this.progress
    );
    if (!picked) return null;

    this.scheduler.scheduleNext(nowMs, opts.freqMode ?? 'normal');

    if (picked.kind === 'episode') {
      return this.startEpisode(picked.payloadId, model, picked.persona);
    }
    if (picked.kind === 'duo_choreo') {
      return this.startDuoChoreoSkit(picked.payloadId as DuoChoreoId, model, true);
    }
    return this.startSoloClipSkit(picked.payloadId as StoryClipId, model, picked.persona, true);
  }

  handlePetClick(
    model: CharacterModelId,
    zone: 'head' | 'body' | 'hud',
    localX = 0.5,
    flipHorizontal = false
  ): StoryActionCommand | null {
    if (zone === 'hud') return null;
    if (this.activeNode && this.activeEpisode) {
      if (this.activeNode.choices && this.activeNode.choices.length > 0) {
        const choiceId = this.pickAutoChoice(this.activeEpisode, this.activeNode);
        if (choiceId) return this.choose(choiceId);
      }
      return this.advance();
    }
    const duo = isDuoModel(model);
    const effX = flipHorizontal ? 1 - localX : localX;
    const clickedPersona: PersonaId = duo ? (effX < 0.5 ? 'chaochao' : 'jingjing') : personaForModel(model);

    if (this.activeQuipView) {
      return this.startRandomEpisode(model, clickedPersona);
    }
    if (this.randomSeed % 3 === 2) {
      this.randomSeed += 1;
      return this.triggerQuip(model, clickedPersona);
    }
    return this.startRandomEpisode(model, clickedPersona);
  }

  choose(choiceId: string): StoryActionCommand | null {
    if (!this.activeEpisode || !this.activeNode || !this.activeNode.choices) return null;
    const choice = this.activeNode.choices.find((c) => c.id === choiceId);
    if (!choice) return null;

    const nextNode = this.activeEpisode.nodes[choice.nextNodeId];
    if (!nextNode) return null;

    let dirty = false;
    if (choice.bondDelta && choice.bondDelta > 0) {
      this.progress.bondXp += choice.bondDelta;
      dirty = true;
    }
    if (choice.setFlags) {
      for (const flag of choice.setFlags) {
        if (!this.progress.flags.includes(flag)) {
          this.progress.flags.push(flag);
          dirty = true;
        }
      }
    }
    if (dirty) this.persist();

    this.activeNode = nextNode;
    return this.buildNodeCommand(this.activeEpisode, nextNode, this.activePersona, this.activeIsDuo);
  }

  advance(): StoryActionCommand | null {
    if (this.activeQuipView) {
      this.activeQuipView = null;
      this.autoAdvanceRemainingSec = 0;
      return { kind: 'close' };
    }
    if (!this.activeEpisode || !this.activeNode) return null;
    if (this.activeNode.choices && this.activeNode.choices.length > 0) return null;
    if (!this.activeNode.nextNodeId) {
      this.activeEpisode = null;
      this.activeNode = null;
      this.autoAdvanceRemainingSec = 0;
      return { kind: 'close' };
    }
    const nextNode = this.activeEpisode.nodes[this.activeNode.nextNodeId];
    if (!nextNode) {
      this.activeEpisode = null;
      this.activeNode = null;
      this.autoAdvanceRemainingSec = 0;
      return { kind: 'close' };
    }
    this.activeNode = nextNode;
    return this.buildNodeCommand(this.activeEpisode, nextNode, this.activePersona, this.activeIsDuo);
  }

  close(): void {
    this.activeEpisode = null;
    this.activeNode = null;
    this.activeQuipView = null;
    this.autoAdvanceRemainingSec = 0;
  }

  evaluateAutoTriggers(ctx: StoryTriggerContext): StoryActionCommand | null {
    this.lastTodayKeys = ctx.todayKeys;
    const freq: StoryFrequencyMode = ctx.storyFrequency ?? 'normal';
    if (this.scheduler.nextTriggerAtMs === 0) {
      this.scheduler.scheduleNext(ctx.nowMs, freq);
    }

    const duo = isDuoModel(ctx.model);
    const persona = personaForModel(ctx.model);
    if (this.progress.lastModelPersona !== persona) {
      const prev = this.progress.lastModelPersona;
      this.progress.lastModelPersona = persona;
      if (prev && ctx.enableStories && !this.isOpen() && !duo) {
        this.progress.lastAutoTriggerMs = ctx.nowMs;
        this.scheduler.scheduleNext(ctx.nowMs, freq);
        this.persist();
        return this.startEpisode('dual_secret_handover', ctx.model);
      }
      this.persist();
    }

    if (!ctx.enableStories || this.isOpen()) return null;

    if (ctx.modelChangedFrom) {
      const wasDuo = isDuoModel(ctx.modelChangedFrom);
      if (duo && !wasDuo) {
        this.progress.lastAutoTriggerMs = ctx.nowMs;
        this.scheduler.scheduleNext(ctx.nowMs, freq);
        this.persist();
        return this.startEpisode('duo_ep_morning_duo', ctx.model);
      }
      if (!duo && personaForModel(ctx.modelChangedFrom) !== persona) {
        this.progress.lastAutoTriggerMs = ctx.nowMs;
        this.scheduler.scheduleNext(ctx.nowMs, freq);
        this.persist();
        return this.startEpisode('dual_secret_handover', ctx.model);
      }
    }

    if (ctx.isDragging || ctx.kpm > 120) {
      if (ctx.nowMs >= this.scheduler.nextTriggerAtMs) {
        this.scheduler.defer(ctx.nowMs, 15_000);
      }
      return null;
    }

    const eventCooldownOk = ctx.nowMs - this.progress.lastAutoTriggerMs >= EVENT_COOLDOWN_MS;

    // 1. Daily greeting (respects morning vs late-night shift & duo mode)
    if (this.progress.lastGreetingDay !== ctx.dayKey && eventCooldownOk) {
      this.progress.lastGreetingDay = ctx.dayKey;
      this.progress.lastAutoTriggerMs = ctx.nowMs;
      this.scheduler.scheduleNext(ctx.nowMs, freq);
      this.persist();
      if (ctx.hour >= 21 || ctx.hour < 5) {
        return this.startEpisode(duo ? 'duo_ep_midnight_squad' : 'shared_overtime_rescue', ctx.model);
      }
      return this.startEpisode(duo ? 'duo_ep_morning_duo' : 'shared_morning_checkin', ctx.model);
    }

    // 2. Waking up from idle sleep
    if (ctx.wokeFromSleep && eventCooldownOk) {
      this.progress.lastAutoTriggerMs = ctx.nowMs;
      this.scheduler.scheduleNext(ctx.nowMs, freq);
      this.persist();
      return this.startEpisode('shared_afternoon_slump', ctx.model);
    }

    // 3. Key milestones
    const hitKeyMilestone = KEY_MILESTONES.find(
      (m) => ctx.todayKeys >= m && !this.progress.triggeredKeyMilestones.includes(m)
    );
    if (hitKeyMilestone !== undefined && eventCooldownOk) {
      this.progress.triggeredKeyMilestones.push(hitKeyMilestone);
      this.progress.lastAutoTriggerMs = ctx.nowMs;
      this.scheduler.scheduleNext(ctx.nowMs, freq);
      this.persist();
      return this.startEpisode(duo ? 'duo_ep_bug_combo' : 'shared_keyboard_fire', ctx.model);
    }

    // 4. Petting milestones
    const hitPetMilestone = PET_MILESTONES.find(
      (m) => ctx.petCount >= m && !this.progress.triggeredPetMilestones.includes(m)
    );
    if (hitPetMilestone !== undefined && eventCooldownOk) {
      this.progress.triggeredPetMilestones.push(hitPetMilestone);
      this.progress.lastAutoTriggerMs = ctx.nowMs;
      this.scheduler.scheduleNext(ctx.nowMs, freq);
      this.persist();
      return this.startEpisode('shared_petting_fluster', ctx.model);
    }

    // 5. Randomized full-coverage spontaneous scheduler
    if (ctx.nowMs >= this.scheduler.nextTriggerAtMs) {
      this.progress.lastAutoTriggerMs = ctx.nowMs;
      return this.triggerRandomScenario(ctx.model, {
        nowMs: ctx.nowMs,
        hour: ctx.hour,
        kpm: ctx.kpm,
        wokeFromSleep: ctx.wokeFromSleep,
        petCount: ctx.petCount,
        freqMode: freq,
      });
    }

    return null;
  }
}
