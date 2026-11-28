import test from 'node:test';
import assert from 'node:assert/strict';
import { STORY_EPISODES } from './episodes.ts';
import { CLIP_CATALOG, DUO_CHOREO_CATALOG } from './storyTypes.ts';
import { personaForModel, StoryEngine } from './storyEngine.ts';
import { FREQUENCY_WINDOWS_MS, getEligibleScenarios, StoryScheduler } from './storyScheduler.ts';

function createSeededRng(seed = 1234567): () => number {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

test('all 16 episodes and 8 duo choreographies have valid graphs, bilingual text, and clip IDs', () => {
  assert.equal(STORY_EPISODES.length, 16);
  assert.equal(DUO_CHOREO_CATALOG.length, 8);
  const validClips = new Set(CLIP_CATALOG.map((c) => c.id));
  const validDuoIds = new Set(DUO_CHOREO_CATALOG.map((d) => d.id));
  const coveredClips = new Set<string>();
  const coveredDuos = new Set<string>();

  for (const duo of DUO_CHOREO_CATALOG) {
    assert(duo.title.zh.trim().length > 0 && duo.title.en.trim().length > 0);
    assert(validClips.has(duo.chao.clip), `Invalid chao clip ${duo.chao.clip} in ${duo.id}`);
    assert(validClips.has(duo.jing.clip), `Invalid jing clip ${duo.jing.clip} in ${duo.id}`);
  }

  for (const ep of STORY_EPISODES) {
    assert(ep.title.zh.trim().length > 0 && ep.title.en.trim().length > 0, `Empty title on ${ep.id}`);
    assert(ep.nodes[ep.startNodeId], `Missing start node ${ep.startNodeId} on ${ep.id}`);

    for (const [nodeId, node] of Object.entries(ep.nodes)) {
      assert.equal(node.id, nodeId, `Mismatched node id in ${ep.id}`);
      assert(node.text.zh.trim().length > 0 && node.text.en.trim().length > 0, `Empty text in ${ep.id}.${nodeId}`);
      if (node.clip) {
        assert(validClips.has(node.clip), `Invalid clip ${node.clip} in ${ep.id}.${nodeId}`);
        coveredClips.add(node.clip);
      }
      if (node.duoChoreo) {
        assert(validDuoIds.has(node.duoChoreo), `Invalid duoChoreo ${node.duoChoreo} in ${ep.id}.${nodeId}`);
        coveredDuos.add(node.duoChoreo);
      }
      if (node.nextNodeId) {
        assert(ep.nodes[node.nextNodeId], `Broken nextNodeId ${node.nextNodeId} in ${ep.id}.${nodeId}`);
      }
      if (node.choices) {
        for (const ch of node.choices) {
          assert(ch.label.zh.trim().length > 0 && ch.label.en.trim().length > 0, `Empty choice label in ${ep.id}.${nodeId}`);
          assert(ep.nodes[ch.nextNodeId], `Broken choice nextNodeId ${ch.nextNodeId} in ${ep.id}.${nodeId}`);
        }
      }
    }
  }

  assert.equal(coveredClips.size, 16, `Expected all 16 clips covered in stories, got ${coveredClips.size}`);
  assert(coveredDuos.size >= 7, `Expected duo episodes to reference >= 7 duo choreos, got ${coveredDuos.size}`);
});

test('persona mapping, branching choices, bond XP, token substitution, and persistence round-trip', () => {
  assert.equal(personaForModel('chao_real'), 'chaochao');
  assert.equal(personaForModel('chaochao'), 'chaochao');
  assert.equal(personaForModel('tripo'), 'jingjing');
  assert.equal(personaForModel('jingjing'), 'jingjing');

  let savedJson = '';
  const engine = new StoryEngine({
    onSave: (json) => {
      savedJson = json;
    },
    rng: createSeededRng(42),
  });

  const morning = engine.startEpisode('shared_morning_checkin', 'chao_real');
  assert(morning && morning.view);
  const afterCoffee = engine.choose('c_coffee');
  assert(afterCoffee && afterCoffee.view?.isEnding);
  assert(engine.progress.flags.includes('drink_coffee'));
  assert(engine.progress.bondXp >= 15);
  engine.close();

  engine.evaluateAutoTriggers({
    nowMs: 1_000,
    hour: 10,
    dayKey: '2026-11-28',
    model: 'chao_real',
    todayKeys: 1234,
    kpm: 60,
    petCount: 0,
    wokeFromSleep: false,
    enableStories: false,
  });

  const court1 = engine.startEpisode('chao_court_break', 'chao_real');
  assert(court1?.view?.node.text.zh.includes('1,234') || court1?.view?.node.text.zh.includes('1234'));
  assert.equal(court1?.clip, 'crossover_dribble');

  const court2 = engine.advance();
  assert(court2?.view?.node.choices?.length === 3);

  const courtEnd = engine.choose('c_shoot');
  assert.equal(courtEnd?.clip, 'basketball_shot');
  assert(courtEnd?.view?.isEnding);
  assert(courtEnd?.view?.node.text.zh.includes('冰美式'));
  assert(engine.getBondLevel().level >= 2);
  assert(savedJson.length > 10);

  const restored = new StoryEngine();
  restored.loadProgress(savedJson);
  assert.equal(restored.progress.bondXp, engine.progress.bondXp);
  assert(restored.progress.completedEpisodes.includes('chao_court_break'));
  assert(restored.progress.unlockedEndings['chao_court_break:end_swish']);
  assert((restored.progress.scenarioPlayCounts['ep:chao_court_break'] || 0) >= 1);
});

test('auto triggers respect event cooldown, key milestones, persona handover, and duo entry', () => {
  const engine = new StoryEngine({ rng: createSeededRng(99) });
  const baseCtx = {
    nowMs: 1_000_000,
    hour: 9,
    dayKey: '2026-11-28',
    model: 'chao_real' as const,
    todayKeys: 10,
    kpm: 30,
    petCount: 0,
    wokeFromSleep: false,
    enableStories: true,
    storyFrequency: 'normal' as const,
  };

  const first = engine.evaluateAutoTriggers(baseCtx);
  assert.equal(first?.view?.episodeId, 'shared_morning_checkin');
  engine.close();

  // Immediately hitting 500 keys within 2-min event cooldown should NOT spam
  const spamBlocked = engine.evaluateAutoTriggers({
    ...baseCtx,
    nowMs: 1_010_000,
    todayKeys: 520,
  });
  assert.equal(spamBlocked, null);

  // After event cooldown passes, key milestone triggers keyboard fire episode
  const keyMilestone = engine.evaluateAutoTriggers({
    ...baseCtx,
    nowMs: 1_150_000,
    todayKeys: 520,
  });
  assert.equal(keyMilestone?.view?.episodeId, 'shared_keyboard_fire');
  engine.close();

  // Switching persona triggers dual handover episode
  const handover = engine.evaluateAutoTriggers({
    ...baseCtx,
    nowMs: 1_160_000,
    model: 'tripo',
    modelChangedFrom: 'chao_real',
  });
  assert.equal(handover?.view?.episodeId, 'dual_secret_handover');
  engine.close();

  // Switching into Duo mode triggers duo morning check-in
  const enterDuo = engine.evaluateAutoTriggers({
    ...baseCtx,
    nowMs: 1_170_000,
    model: 'duo_real',
    modelChangedFrom: 'tripo',
  });
  assert.equal(enterDuo?.view?.episodeId, 'duo_ep_morning_duo');
});

test('StoryScheduler randomizes intervals with variance, defers during rapid typing, and hits 100% coverage in solo and duo modes', () => {
  const scheduler = new StoryScheduler(createSeededRng(20261128));
  for (const mode of ['lively', 'normal', 'quiet'] as const) {
    const [minMs, maxMs] = FREQUENCY_WINDOWS_MS[mode];
    const samples: number[] = [];
    for (let i = 0; i < 20; i++) {
      const iv = scheduler.sampleIntervalMs(mode);
      assert(iv >= minMs && iv <= maxMs, `${mode} interval ${iv} out of [${minMs}, ${maxMs}]`);
      samples.push(iv);
    }
    const uniqueCount = new Set(samples).size;
    assert(uniqueCount >= 10, `Expected randomized variance for ${mode}, got ${uniqueCount} unique values`);
  }

  // Verify 100% coverage in Solo Mode & Duo Mode with zero consecutive duplicates
  for (const model of ['chao_real', 'tripo', 'duo_real'] as const) {
    const engine = new StoryEngine({ rng: createSeededRng(777) });
    const eligible = getEligibleScenarios(model);
    let prevEp = '';
    const draws = eligible.length * 2;
    for (let i = 0; i < draws; i++) {
      const cmd = engine.triggerRandomScenario(model, {
        nowMs: 5_000_000 + i * 300_000,
        hour: [9, 15, 22][i % 3],
        kpm: i % 4 === 0 ? 80 : 10,
        wokeFromSleep: i % 5 === 0,
        petCount: i % 3 === 0 ? 5 : 0,
        freqMode: 'normal',
      });
      assert(cmd && cmd.view, `Expected command on draw ${i} for ${model}`);
      assert.notEqual(cmd.view.episodeId, prevEp, `Consecutive duplicate scenario ${prevEp} on ${model}`);
      prevEp = cmd.view.episodeId;
      engine.close();
    }
    const stats = engine.getCoverageStats(model);
    assert.equal(stats.percent, 100, `Expected 100% scenario coverage for ${model}, got ${stats.seen}/${stats.total} (${stats.percent}%)`);
  }

  // Verify rapid typing (>120 KPM) defers scheduled trigger cleanly, and frequency change updates immediately
  const engine = new StoryEngine({ rng: createSeededRng(888) });
  engine.evaluateAutoTriggers({
    nowMs: 100_000,
    hour: 10,
    dayKey: '2026-11-28',
    model: 'duo_real',
    todayKeys: 0,
    kpm: 0,
    petCount: 0,
    wokeFromSleep: false,
    enableStories: true,
    storyFrequency: 'normal',
  });
  engine.close();

  const dueAt = engine.scheduler.nextTriggerAtMs;
  const deferred = engine.evaluateAutoTriggers({
    nowMs: dueAt + 500,
    hour: 10,
    dayKey: '2026-11-28',
    model: 'duo_real',
    todayKeys: 100,
    kpm: 150,
    petCount: 0,
    wokeFromSleep: false,
    enableStories: true,
    storyFrequency: 'normal',
  });
  assert.equal(deferred, null, 'Expected rapid typing >120 KPM to defer spontaneous trigger');
  assert(engine.scheduler.nextTriggerAtMs > dueAt + 10_000, 'Expected scheduler to push nextTriggerAtMs forward');

  // Switching to lively pulls nextTriggerAtMs within [45s..110s] from now
  const switchNow = dueAt + 1_000;
  engine.onFrequencyChange(switchNow, 'lively');
  const delta = engine.scheduler.nextTriggerAtMs - switchNow;
  assert(delta >= 45_000 && delta <= 110_000, `Expected lively reschedule within 45-110s, got ${delta}`);
});

test('autonomous stepAutoPlay advances multi-beat branching episodes, covers all endings, and closes cleanly', () => {
  const engine = new StoryEngine({ rng: createSeededRng(1024) });

  // Run chao_court_break (3 endings) 3 times purely via stepAutoPlay(dt) without manual choose()/advance()
  for (let run = 0; run < 3; run++) {
    const start = engine.startEpisode('chao_court_break', 'chao_real');
    assert(start?.view);
    let closed = false;
    let sawChoiceOutcome = false;
    for (let tick = 0; tick < 80; tick++) {
      const cmd = engine.stepAutoPlay(0.5);
      if (!cmd) continue;
      if (cmd.kind === 'story' && cmd.view?.isEnding) {
        sawChoiceOutcome = true;
      }
      if (cmd.kind === 'close') {
        closed = true;
        break;
      }
    }
    assert(sawChoiceOutcome, `Expected stepAutoPlay to reach ending on run ${run}`);
    assert(closed, `Expected stepAutoPlay to auto-close after ending on run ${run}`);
    assert.equal(engine.isOpen(), false);
  }

  // Coverage-aware branch auto-pick should have unlocked all 3 court break endings
  const courtEndings = Object.keys(engine.progress.unlockedEndings).filter((k) =>
    k.startsWith('chao_court_break:')
  );
  assert.equal(courtEndings.length, 3, `Expected all 3 endings unlocked, got ${courtEndings.join(', ')}`);
  assert(engine.progress.bondXp >= 40, 'Expected bond XP awarded across autonomous endings');

  // Verify Duo episode also plays autonomously and dismissSpontaneousIfOpen cleanly cancels it
  const duoStart = engine.startEpisode('duo_ep_street_battle', 'duo_real');
  assert(duoStart?.view && engine.isOpen());
  const dismissed = engine.dismissSpontaneousIfOpen();
  assert.equal(dismissed, true);
  assert.equal(engine.isOpen(), false);
  assert.equal(engine.stepAutoPlay(1.0), null);
});
