import type {
  CharacterModelId,
  DuoChoreoId,
  StoryClipId,
  StoryEmoteId,
  StoryFrequencyMode,
} from '../core/types.ts';
import type { ExpressionMode, ParticleKind } from '../core/petPhysics.ts';

export type PersonaId = 'chaochao' | 'jingjing';

export type SpeakerRole =
  | 'self'
  | 'partner_cameo'
  | 'narrator'
  | 'chaochao'
  | 'jingjing'
  | 'both';

export interface LocalizedText {
  zh: string;
  en: string;
}

export interface ClipCatalogEntry {
  id: StoryClipId;
  icon: string;
  title: LocalizedText;
  previewDurationSec: number;
  category: 'sport' | 'dance' | 'work' | 'mood';
}

export const CLIP_CATALOG: ClipCatalogEntry[] = [
  { id: 'basketball_shot', icon: '🏀', title: { zh: '招牌投篮', en: 'Jump Shot' }, previewDurationSec: 5.5, category: 'sport' },
  { id: 'crossover_dribble', icon: '🏀', title: { zh: '胯下运球', en: 'Crossover Dribble' }, previewDurationSec: 5.5, category: 'sport' },
  { id: 'dance_01', icon: '💃', title: { zh: '元气街舞', en: 'Street Dance' }, previewDurationSec: 6.0, category: 'dance' },
  { id: 'dance_03', icon: '🎶', title: { zh: '律动摇摆', en: 'Groove Dance' }, previewDurationSec: 6.0, category: 'dance' },
  { id: 'clap', icon: '👏', title: { zh: '热烈鼓掌', en: 'Big Applause' }, previewDurationSec: 4.5, category: 'mood' },
  { id: 'greet_02', icon: '👋', title: { zh: '热情挥手', en: 'Warm Greeting' }, previewDurationSec: 4.4, category: 'mood' },
  { id: 'box_01', icon: '🥊', title: { zh: '拳击热身', en: 'Shadow Box' }, previewDurationSec: 2.5, category: 'sport' },
  { id: 'box_02', icon: '🥊', title: { zh: '组合重拳', en: 'Combo Punch' }, previewDurationSec: 3.0, category: 'sport' },
  { id: 'fire', icon: '🔥', title: { zh: '火力全开', en: 'Fired Up' }, previewDurationSec: 2.2, category: 'work' },
  { id: 'dig', icon: '⛏️', title: { zh: '疯狂搬砖', en: 'Grind Mode' }, previewDurationSec: 5.0, category: 'work' },
  { id: 'defeat_03', icon: '😫', title: { zh: '加班破防', en: 'Overtime KO' }, previewDurationSec: 5.2, category: 'work' },
  { id: 'complain_02', icon: '😤', title: { zh: '叉腰吐槽', en: 'Sassy Rant' }, previewDurationSec: 5.0, category: 'mood' },
  { id: 'frustrated_02', icon: '🤯', title: { zh: '崩溃抓狂', en: 'Bug Panic' }, previewDurationSec: 5.0, category: 'work' },
  { id: 'afraid', icon: '😱', title: { zh: '老板来了', en: 'Boss Alert' }, previewDurationSec: 3.0, category: 'mood' },
  { id: 'cry', icon: '😭', title: { zh: '委屈哭哭', en: 'Dramatic Cry' }, previewDurationSec: 5.0, category: 'mood' },
  { id: 'freaky', icon: '🤪', title: { zh: '放飞搞怪', en: 'Goofy Vibe' }, previewDurationSec: 2.4, category: 'dance' },
];

export function getClipCatalogEntry(clipId: StoryClipId): ClipCatalogEntry {
  return CLIP_CATALOG.find((c) => c.id === clipId) ?? CLIP_CATALOG[0];
}

export interface DuoChoreoActorPart {
  clip: StoryClipId;
  durationSec: number;
  delaySec?: number;
  facingYaw?: number;
  expression?: ExpressionMode;
  particles?: ParticleKind[];
}

export interface DuoChoreoSpec {
  id: DuoChoreoId;
  icon: string;
  title: LocalizedText;
  subtitle: LocalizedText;
  chao: DuoChoreoActorPart;
  jing: DuoChoreoActorPart;
}

export const DUO_CHOREO_CATALOG: DuoChoreoSpec[] = [
  {
    id: 'duo_street_battle',
    icon: '💃',
    title: { zh: '双人街舞 Battle', en: 'Desk Dance Battle' },
    subtitle: { zh: '超超酷炫街舞 vs 静静律动摇摆', en: 'Chaochao street groove meets Jingjing rhythm' },
    chao: { clip: 'dance_01', durationSec: 5.8, facingYaw: 0.14, expression: 'pet', particles: ['star', 'spark'] },
    jing: { clip: 'dance_03', durationSec: 5.8, delaySec: 0.12, facingYaw: -0.14, expression: 'pet', particles: ['heart', 'star'] },
  },
  {
    id: 'duo_court_cheer',
    icon: '🏀',
    title: { zh: '绝杀投篮+鼓掌', en: '3-Pointer & Applause' },
    subtitle: { zh: '超超招牌跳投，静静全场鼓掌打气', en: 'Chaochao shoots the three while Jingjing cheers' },
    chao: { clip: 'basketball_shot', durationSec: 5.5, facingYaw: 0.10, expression: 'hunt', particles: ['spark', 'star'] },
    jing: { clip: 'clap', durationSec: 5.2, delaySec: 0.35, facingYaw: -0.34, expression: 'pet', particles: ['heart', 'star'] },
  },
  {
    id: 'duo_boss_panic',
    icon: '😱',
    title: { zh: '老板来了双人急诊', en: 'Boss Alert Panic' },
    subtitle: { zh: '双人同步进入一级摸鱼光学伪装', en: 'Synchronized boss-incoming emergency scramble' },
    chao: { clip: 'fire', durationSec: 2.8, delaySec: 0.18, facingYaw: 0.12, expression: 'hunt', particles: ['spark'] },
    jing: { clip: 'afraid', durationSec: 3.0, facingYaw: -0.12, expression: 'hunt', particles: ['spark'] },
  },
  {
    id: 'duo_overtime_ko',
    icon: '😫',
    title: { zh: '加班双双破防', en: 'Overtime Double KO' },
    subtitle: { zh: '需求文档又加页，两人原地一起崩溃', en: 'Scope creep hits both desk buddies at once' },
    chao: { clip: 'defeat_03', durationSec: 4.8, facingYaw: 0.16, expression: 'sleep', particles: ['sleepZ'] },
    jing: { clip: 'cry', durationSec: 4.8, delaySec: 0.20, facingYaw: -0.22, expression: 'sleep', particles: ['sleepZ'] },
  },
  {
    id: 'duo_tag_boxing',
    icon: '🥊',
    title: { zh: '双人组合拳打Bug', en: 'Tag-Team Bug Boxing' },
    subtitle: { zh: '左右开弓！重拳接力把奇葩需求打飞', en: 'Alternating punches KO absurd feature requests' },
    chao: { clip: 'box_02', durationSec: 3.2, facingYaw: 0.08, expression: 'hunt', particles: ['spark', 'star'] },
    jing: { clip: 'box_01', durationSec: 3.2, delaySec: 0.32, facingYaw: -0.08, expression: 'hunt', particles: ['spark'] },
  },
  {
    id: 'duo_greet_sync',
    icon: '👋',
    title: { zh: '双搭子元气迎宾', en: 'Double Welcome Wave' },
    subtitle: { zh: '超超静静同框热情挥手问候', en: 'Synchronized warm desk greeting from both' },
    chao: { clip: 'greet_02', durationSec: 4.4, facingYaw: 0.10, expression: 'pet', particles: ['star'] },
    jing: { clip: 'greet_02', durationSec: 4.4, delaySec: 0.16, facingYaw: -0.10, expression: 'pet', particles: ['heart', 'star'] },
  },
  {
    id: 'duo_grind_sprint',
    icon: '⛏️',
    title: { zh: '双倍搬砖狂飙', en: '2x Grind Sprint' },
    subtitle: { zh: '一个狂挖待办，一个火力全开督战', en: 'Double speedrun clearing the sprint backlog' },
    chao: { clip: 'dig', durationSec: 4.8, facingYaw: 0.12, expression: 'hunt', particles: ['spark'] },
    jing: { clip: 'clap', durationSec: 4.6, delaySec: 0.25, facingYaw: -0.32, expression: 'pet', particles: ['star'] },
  },
  {
    id: 'duo_banter_comedy',
    icon: '🤪',
    title: { zh: '静静吐槽vs超超搞怪', en: 'Sassy Rant vs Goofy' },
    subtitle: { zh: '静静叉腰数落拼单黑幕，超超放飞耍宝', en: 'Jingjing rants while Chaochao acts completely unbothered' },
    chao: { clip: 'freaky', durationSec: 3.6, delaySec: 0.25, facingYaw: 0.28, expression: 'pet', particles: ['star'] },
    jing: { clip: 'complain_02', durationSec: 4.4, facingYaw: -0.36, expression: 'hunt', particles: ['spark'] },
  },
];

export function getDuoChoreoSpec(duoId: DuoChoreoId): DuoChoreoSpec {
  return DUO_CHOREO_CATALOG.find((d) => d.id === duoId) ?? DUO_CHOREO_CATALOG[0];
}

export interface StoryChoice {
  id: string;
  label: LocalizedText;
  nextNodeId: string;
  bondDelta?: number;
  setFlags?: string[];
  tag?: LocalizedText;
}

export interface StoryNode {
  id: string;
  speaker: SpeakerRole;
  text: LocalizedText;
  nextNodeId?: string;
  choices?: StoryChoice[];
  clip?: StoryClipId;
  clipDurationSec?: number;
  clipTarget?: PersonaId | 'both';
  duoChoreo?: DuoChoreoId;
  actorFacing?: { chaochao?: number; jingjing?: number };
  emote?: StoryEmoteId;
  expression?: ExpressionMode;
  particles?: ParticleKind[];
  endingTitle?: LocalizedText;
  bondBonus?: number;
}

export interface StoryEpisode {
  id: string;
  title: LocalizedText;
  subtitle: LocalizedText;
  personas: PersonaId[];
  mode?: 'solo' | 'duo' | 'both';
  triggerHint: LocalizedText;
  startNodeId: string;
  nodes: Record<string, StoryNode>;
}

export interface StoryProgressState {
  version: 1;
  bondXp: number;
  completedEpisodes: string[];
  unlockedEndings: Record<string, string>;
  flags: string[];
  lastAutoTriggerMs: number;
  lastGreetingDay: string;
  triggeredKeyMilestones: number[];
  triggeredPetMilestones: number[];
  lastModelPersona?: PersonaId;
  scenarioPlayCounts: Record<string, number>;
  recentScenarioIds: string[];
}

export interface BondLevelInfo {
  level: number;
  title: LocalizedText;
  xp: number;
  nextLevelXp: number;
  progress: number;
}

export interface StoryCoverageStats {
  seen: number;
  total: number;
  percent: number;
}

export interface StoryViewState {
  episodeId: string;
  episodeTitle: LocalizedText;
  node: StoryNode;
  persona: PersonaId;
  isDuoMode: boolean;
  bond: BondLevelInfo;
  isEnding: boolean;
  endingTitle?: LocalizedText;
  isQuip?: boolean;
  isSpontaneousQuip?: boolean;
}

export interface StoryActionCommand {
  kind: 'story' | 'quip' | 'close';
  view?: StoryViewState;
  clip?: StoryClipId;
  clipDurationSec?: number;
  clipTarget?: PersonaId | 'both';
  duoChoreo?: DuoChoreoId;
  actorFacing?: { chaochao?: number; jingjing?: number };
  emote?: StoryEmoteId;
  expression?: ExpressionMode;
  particles?: ParticleKind[];
  interruptible?: boolean;
}

export interface StoryTriggerContext {
  nowMs: number;
  hour: number;
  dayKey: string;
  model: CharacterModelId;
  todayKeys: number;
  kpm: number;
  petCount: number;
  isDragging?: boolean;
  wokeFromSleep: boolean;
  modelChangedFrom?: CharacterModelId;
  enableStories: boolean;
  storyFrequency?: StoryFrequencyMode;
}
