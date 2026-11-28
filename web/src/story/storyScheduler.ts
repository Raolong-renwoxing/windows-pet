import {
  isDuoModel,
  type CharacterModelId,
  type StoryClipId,
  type StoryFrequencyMode,
} from '../core/types.ts';
import {
  CLIP_CATALOG,
  DUO_CHOREO_CATALOG,
  type PersonaId,
  type StoryCoverageStats,
  type StoryProgressState,
  type StoryTriggerContext,
} from './storyTypes.ts';
import { STORY_EPISODES } from './episodes.ts';

export const FREQUENCY_WINDOWS_MS: Record<StoryFrequencyMode, [number, number]> = {
  lively: [45_000, 110_000],
  normal: [90_000, 240_000],
  quiet: [240_000, 480_000],
};

export interface ScenarioEntry {
  id: string;
  kind: 'episode' | 'duo_choreo' | 'solo_clip';
  mode: 'solo' | 'duo' | 'any';
  persona?: PersonaId;
  timeAffinity?: Array<'morning' | 'afternoon' | 'night'>;
  activityAffinity?: Array<'typing' | 'sleepWake' | 'petting'>;
  payloadId: string;
}

const EPISODE_TIME_AFFINITY: Record<string, Array<'morning' | 'afternoon' | 'night'>> = {
  shared_morning_checkin: ['morning'],
  duo_ep_morning_duo: ['morning'],
  shared_afternoon_slump: ['afternoon'],
  shared_overtime_rescue: ['night'],
  duo_ep_midnight_squad: ['night'],
};

const EPISODE_ACTIVITY_AFFINITY: Record<string, Array<'typing' | 'sleepWake' | 'petting'>> = {
  shared_keyboard_fire: ['typing'],
  duo_ep_bug_combo: ['typing'],
  shared_afternoon_slump: ['sleepWake'],
  shared_petting_fluster: ['petting'],
};

const CLIP_ACTIVITY_AFFINITY: Partial<Record<StoryClipId, Array<'typing' | 'sleepWake' | 'petting'>>> = {
  fire: ['typing'],
  dig: ['typing'],
  clap: ['typing', 'petting'],
  greet_02: ['petting'],
  cry: ['sleepWake'],
  defeat_03: ['sleepWake'],
  dance_01: ['sleepWake'],
};

function buildScenarioPool(): ScenarioEntry[] {
  const pool: ScenarioEntry[] = [];

  for (const ep of STORY_EPISODES) {
    const mode = ep.mode ?? 'both';
    const soloPersona = ep.personas.length === 1 ? ep.personas[0] : undefined;
    pool.push({
      id: `ep:${ep.id}`,
      kind: 'episode',
      mode: mode === 'duo' ? 'duo' : mode === 'solo' ? 'solo' : 'any',
      persona: soloPersona,
      timeAffinity: EPISODE_TIME_AFFINITY[ep.id],
      activityAffinity: EPISODE_ACTIVITY_AFFINITY[ep.id],
      payloadId: ep.id,
    });
  }

  for (const duo of DUO_CHOREO_CATALOG) {
    pool.push({
      id: `duo:${duo.id}`,
      kind: 'duo_choreo',
      mode: 'duo',
      payloadId: duo.id,
    });
  }

  for (const clip of CLIP_CATALOG) {
    pool.push({
      id: `clip:${clip.id}`,
      kind: 'solo_clip',
      mode: 'any',
      activityAffinity: CLIP_ACTIVITY_AFFINITY[clip.id],
      payloadId: clip.id,
    });
  }

  return pool;
}

export const SCENARIO_POOL: ScenarioEntry[] = buildScenarioPool();

export function personaForModelId(model: CharacterModelId): PersonaId {
  return model === 'chao_real' || model === 'chaochao' || model === 'duo_real' || model === 'duo_chibi'
    ? 'chaochao'
    : 'jingjing';
}

export function getEligibleScenarios(model: CharacterModelId): ScenarioEntry[] {
  const duo = isDuoModel(model);
  const persona = personaForModelId(model);

  return SCENARIO_POOL.filter((entry) => {
    if (duo) {
      return entry.mode === 'duo' || entry.mode === 'any';
    }
    if (entry.mode === 'duo') return false;
    if (entry.persona && entry.persona !== persona) return false;
    return true;
  });
}

function getTimeBucket(hour: number): 'morning' | 'afternoon' | 'night' {
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 20) return 'afternoon';
  return 'night';
}

export class StoryScheduler {
  private rng: () => number;
  nextTriggerAtMs = 0;

  constructor(rng: () => number = Math.random) {
    this.rng = rng;
  }

  sampleIntervalMs(freqMode: StoryFrequencyMode): number {
    const [minMs, maxMs] = FREQUENCY_WINDOWS_MS[freqMode] ?? FREQUENCY_WINDOWS_MS.normal;
    // Triangular distribution (mean of two uniforms) for natural organic timing
    const u = (this.rng() + this.rng()) * 0.5;
    return Math.round(minMs + u * (maxMs - minMs));
  }

  scheduleNext(nowMs: number, freqMode: StoryFrequencyMode): number {
    this.nextTriggerAtMs = nowMs + this.sampleIntervalMs(freqMode);
    return this.nextTriggerAtMs;
  }

  defer(nowMs: number, delayMs = 15_000): void {
    this.nextTriggerAtMs = Math.max(this.nextTriggerAtMs, nowMs + delayMs);
  }

  onFrequencyChanged(nowMs: number, freqMode: StoryFrequencyMode): void {
    this.nextTriggerAtMs = nowMs + this.sampleIntervalMs(freqMode);
  }

  recordPlayed(scenarioId: string, progress: StoryProgressState): void {
    progress.scenarioPlayCounts[scenarioId] = (progress.scenarioPlayCounts[scenarioId] || 0) + 1;
    progress.recentScenarioIds.push(scenarioId);
    if (progress.recentScenarioIds.length > 8) {
      progress.recentScenarioIds.splice(0, progress.recentScenarioIds.length - 8);
    }
  }

  pickNextScenario(
    ctx: Pick<StoryTriggerContext, 'model' | 'hour' | 'kpm' | 'wokeFromSleep' | 'petCount'>,
    progress: StoryProgressState
  ): ScenarioEntry | null {
    const eligible = getEligibleScenarios(ctx.model);
    if (eligible.length === 0) return null;

    const recentWindow = Math.min(6, Math.max(0, eligible.length - 1));
    const recentSet = new Set(progress.recentScenarioIds.slice(-recentWindow));
    const filtered = eligible.filter((s) => !recentSet.has(s.id));
    const candidates = filtered.length > 0 ? filtered : eligible;

    const timeBucket = getTimeBucket(ctx.hour);
    const duo = isDuoModel(ctx.model);
    const recentActivity: Array<'typing' | 'sleepWake' | 'petting'> = [];
    if (ctx.kpm >= 50) recentActivity.push('typing');
    if (ctx.wokeFromSleep) recentActivity.push('sleepWake');
    if (ctx.petCount > 0) recentActivity.push('petting');

    const weights = candidates.map((s) => {
      const count = progress.scenarioPlayCounts[s.id] || 0;
      const unplayedBoost = count === 0 ? 4.5 : 1.0;
      let contextAffinity = 1.0;
      if (s.timeAffinity?.includes(timeBucket)) {
        contextAffinity *= 1.45;
      }
      if (s.activityAffinity && recentActivity.some((act) => s.activityAffinity!.includes(act))) {
        contextAffinity *= 1.5;
      }
      if (duo && s.mode === 'duo') {
        contextAffinity *= 1.35;
      }
      return (1 / Math.pow(1 + count, 2.2)) * unplayedBoost * contextAffinity;
    });

    let total = 0;
    for (const w of weights) total += w;
    if (total <= 0) return candidates[0];

    let roll = this.rng() * total;
    for (let i = 0; i < candidates.length; i++) {
      roll -= weights[i];
      if (roll <= 0) return candidates[i];
    }
    return candidates[candidates.length - 1];
  }

  getCoverageStats(model: CharacterModelId, progress: StoryProgressState): StoryCoverageStats {
    const eligible = getEligibleScenarios(model);
    const total = eligible.length;
    if (total === 0) return { seen: 0, total: 0, percent: 100 };
    let seen = 0;
    for (const entry of eligible) {
      if ((progress.scenarioPlayCounts[entry.id] || 0) > 0) {
        seen += 1;
      }
    }
    return {
      seen,
      total,
      percent: Math.round((seen / total) * 100),
    };
  }
}
