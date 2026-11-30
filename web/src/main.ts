import './styles/main.css';
import {
  isDuoModel,
  type CharacterModelId,
  type DuoChoreoId,
  type HostToWebMessage,
  type StoryClipId,
  type StoryFrequencyMode,
  type WebToHostMessage,
} from './core/types.ts';
import { resolveKeyMeta } from './core/keyMap.ts';
import { PetPhysics } from './core/petPhysics.ts';
import { KeyboardHud } from './hud/keyboardHud.ts';
import { StoryHud } from './hud/storyHud.ts';
import { PetScene } from './scene/petScene.ts';
import { StoryEngine } from './story/storyEngine.ts';
import { getClipCatalogEntry, type StoryActionCommand } from './story/storyTypes.ts';

interface ChromeWebViewBridge {
  postMessage(message: string): void;
  addEventListener(type: 'message', listener: (ev: { data: unknown }) => void): void;
}

declare global {
  interface Window {
    chrome?: {
      webview?: ChromeWebViewBridge;
    };
    __PET_DEBUG__?: {
      physics: PetPhysics;
      story: StoryEngine;
      setPose: (pose: 'idle' | 'typing' | 'pet' | 'hunt' | 'sleep' | 'drag') => void;
      setModel: (model: CharacterModelId) => Promise<void>;
      playClip: (clipId: StoryClipId, durationSec?: number, target?: 'chaochao' | 'jingjing' | 'both') => boolean;
      playDuoChoreo: (duoId: DuoChoreoId) => boolean;
      stopClip: () => void;
      triggerStory: (episodeId?: string) => void;
      triggerRandom: () => void;
      setFrequency: (freq: StoryFrequencyMode) => void;
      openCatalog: (tab?: 'episodes' | 'clips' | 'duo') => void;
    };
  }
}

// Quality comes from the registry via URL query (renderer AA is fixed at context creation).
const qualityParam = new URLSearchParams(window.location.search).get('quality');
const physics = new PetPhysics({
  quality:
    qualityParam === 'high' || qualityParam === 'medium' || qualityParam === 'low' ? qualityParam : 'auto',
});
const hudRoot = document.getElementById('hud-root')!;
const petCanvas = document.getElementById('pet-canvas') as HTMLCanvasElement;
const fxCanvas = document.getElementById('fx-canvas') as HTMLCanvasElement;
const hud = new KeyboardHud(hudRoot);

const webview = window.chrome?.webview;

function sendToHost(msg: WebToHostMessage): void {
  if (webview) {
    webview.postMessage(JSON.stringify(msg));
  }
}

const storyEngine = new StoryEngine({
  onSave: (stateJson) => sendToHost({ type: 'pet:storySave', stateJson }),
});
storyEngine.loadProgress();

let petScene!: PetScene;

function applyStoryCommand(cmd: StoryActionCommand | null): void {
  if (!cmd) return;
  if (cmd.kind === 'close') {
    storyHud.hideCard();
    petScene.stopClip();
    petScene.setActorFacing('both', null);
    physics.setStoryExpression(null);
    return;
  }
  if (cmd.view) {
    storyHud.showView(
      cmd.view,
      storyEngine,
      physics.settings.activeModel,
      physics.settings.isEnglish,
      physics.settings.storyFrequency,
      physics.settings.flipHorizontal
    );
  }
  if (cmd.duoChoreo) {
    petScene.playDuoChoreo(cmd.duoChoreo, { interruptible: cmd.interruptible ?? true });
  } else if (cmd.clip) {
    petScene.playClip(cmd.clip, {
      durationSec: cmd.clipDurationSec ?? getClipCatalogEntry(cmd.clip).previewDurationSec,
      target: cmd.clipTarget,
      interruptible: cmd.interruptible ?? true,
    });
  } else {
    petScene.stopClip();
  }

  if (cmd.actorFacing) {
    if (typeof cmd.actorFacing.chaochao === 'number') {
      petScene.setActorFacing('chaochao', cmd.actorFacing.chaochao);
    }
    if (typeof cmd.actorFacing.jingjing === 'number') {
      petScene.setActorFacing('jingjing', cmd.actorFacing.jingjing);
    }
  }

  const reactTarget =
    cmd.view?.node.speaker === 'both'
      ? 'both'
      : cmd.view?.node.speaker === 'chaochao'
        ? 'chaochao'
        : cmd.view?.node.speaker === 'jingjing'
          ? 'jingjing'
          : cmd.clipTarget ?? 'both';

  if (cmd.emote || cmd.expression || (cmd.particles && cmd.particles.length > 0)) {
    petScene.triggerActorReaction(reactTarget, {
      emote: cmd.emote,
      expression: cmd.expression,
      particles: cmd.particles,
    });
  }
}

async function ensureDuoModeForChoreo(): Promise<void> {
  if (isDuoModel(physics.settings.activeModel)) return;
  const nextDuo: CharacterModelId =
    physics.settings.activeModel === 'chaochao' || physics.settings.activeModel === 'jingjing'
      ? 'duo_chibi'
      : 'duo_real';
  physics.settings.activeModel = nextDuo;
  lastTrackedModel = nextDuo;
  sendToHost({ type: 'pet:setModel', model: nextDuo });
  await petScene.loadModel(nextDuo);
  storyHud.syncContext(storyEngine, nextDuo, physics.settings.isEnglish, physics.settings.storyFrequency);
}

const storyHud = new StoryHud(hudRoot, {
  onStartEpisode: (episodeId) =>
    applyStoryCommand(storyEngine.startEpisode(episodeId, physics.settings.activeModel)),
  onPlayClip: (clipId, target) => {
    const meta = getClipCatalogEntry(clipId);
    storyEngine.recordExternalClip(clipId);
    petScene.playClip(clipId, { durationSec: meta.previewDurationSec, target });
    storyHud.syncContext(storyEngine, physics.settings.activeModel, physics.settings.isEnglish, physics.settings.storyFrequency, physics.settings.flipHorizontal);
  },
  onPlayDuoChoreo: (duoId) => {
    void ensureDuoModeForChoreo()
      .then(() => {
        storyEngine.recordExternalDuoChoreo(duoId);
        petScene.playDuoChoreo(duoId, { interruptible: true });
        storyHud.syncContext(storyEngine, physics.settings.activeModel, physics.settings.isEnglish, physics.settings.storyFrequency, physics.settings.flipHorizontal);
      })
      .catch((err) => console.error('ensureDuoModeForChoreo failed:', err));
  },
  onChangeFrequency: (freq) => {
    physics.settings.storyFrequency = freq;
    storyEngine.onFrequencyChange(Date.now(), freq);
    sendToHost({ type: 'pet:setFrequency', frequency: freq });
  },
  onTriggerRandom: () => {
    applyStoryCommand(
      storyEngine.triggerRandomScenario(physics.settings.activeModel, {
        kpm: physics.kpm,
        freqMode: physics.settings.storyFrequency,
      })
    );
  },
  onStopClip: () => petScene.stopClip(),
  onLayoutChange: () => petScene?.emitHitMask(),
});

petScene = new PetScene({
  petCanvas,
  fxCanvas,
  physics,
  hud,
  storyHud,
  onReady: () => sendToHost({ type: 'pet:ready' }),
  onHitMask: (mask) => sendToHost({ type: 'pet:hitMask', mask }),
  onStatsSync: (todayKeys, petCount) => sendToHost({ type: 'pet:statsSync', todayKeys, petCount }),
  onUserInputInterrupt: () => {
    if (storyEngine.dismissSpontaneousIfOpen()) {
      storyHud.hideCard();
      physics.setStoryExpression(null);
    }
  },
  onFrameTick: (dt) => {
    const next = storyEngine.stepAutoPlay(dt);
    if (next) applyStoryCommand(next);
  },
});

let lastTrackedModel: CharacterModelId = physics.settings.activeModel;
let wasSleeping = false;

function runAutoStoryCheck(modelChangedFrom?: CharacterModelId): void {
  const now = new Date();
  const dayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  // Reset web-side daily key count when the local date changes (mirrors host-side rollover).
  physics.setTodayDay(dayKey);
  const isSleepingNow = physics.sleepIntensity.value > 0.55;
  const wokeFromSleep = wasSleeping && !isSleepingNow && physics.time - physics.lastActivityTime < 2.0;
  wasSleeping = isSleepingNow;

  const cmd = storyEngine.evaluateAutoTriggers({
    nowMs: Date.now(),
    hour: now.getHours(),
    dayKey,
    model: physics.settings.activeModel,
    todayKeys: physics.todayKeys,
    kpm: physics.kpm,
    petCount: physics.petCount,
    isDragging: physics.isDragging,
    wokeFromSleep,
    modelChangedFrom,
    enableStories: physics.settings.enableStories,
    storyFrequency: physics.settings.storyFrequency,
  });
  applyStoryCommand(cmd);
}

window.setInterval(() => runAutoStoryCheck(), 1500);

function handleHostMessage(raw: unknown): void {
  let msg: HostToWebMessage;
  if (typeof raw === 'string') {
    try {
      msg = JSON.parse(raw) as HostToWebMessage;
    } catch {
      return;
    }
  } else {
    msg = raw as HostToWebMessage;
  }

  switch (msg.type) {
    case 'input:key':
      petScene.onKeyEvent(msg.code, msg.label, msg.down, msg.hand, msg.todayKeys);
      break;
    case 'input:mouse':
      petScene.onMouseClick(msg.button, msg.down);
      break;
    case 'input:batch':
      for (const ev of msg.events) handleHostMessage(ev);
      break;

    case 'input:tick': {
      // Single host→web message per tick: batched key/mouse events + optional cursor sample
      for (const ev of msg.events) handleHostMessage(ev);
      const c = msg.cursor;
      if (c) {
        petScene.onCursorSample(c.screenX, c.screenY, c.winX, c.winY, c.winW, c.winH, c.vx, c.vy);
      }
      break;
    }

    case 'host:visibility':
      petScene.setPaused(!msg.visible);
      break;

    case 'input:cursor':
      petScene.onCursorSample(
        msg.screenX,
        msg.screenY,
        msg.winX,
        msg.winY,
        msg.winW,
        msg.winH,
        msg.vx,
        msg.vy
      );
      break;
    case 'host:drag':
      petScene.setDrag(msg.dragging, msg.dx, msg.dy);
      break;
    case 'host:petHover':
      petScene.onHeadHover(msg.localX, msg.localY, msg.inside);
      break;
    case 'host:settings': {
      const prevModel = lastTrackedModel;
      const prevFreq = physics.settings.storyFrequency;
      Object.assign(physics.settings, msg.settings);
      if (typeof msg.todayKeys === 'number') physics.todayKeys = msg.todayKeys;
      if (typeof msg.petCount === 'number') physics.petCount = msg.petCount;
      if (typeof msg.storyStateJson === 'string' && msg.storyStateJson.length > 0) {
        storyEngine.loadProgress(msg.storyStateJson);
      }
      if (physics.settings.storyFrequency !== prevFreq) {
        storyEngine.onFrequencyChange(Date.now(), physics.settings.storyFrequency);
      }
      petScene.applySettings();
      storyHud.syncContext(
        storyEngine,
        physics.settings.activeModel,
        physics.settings.isEnglish,
        physics.settings.storyFrequency,
        physics.settings.flipHorizontal
      );
      if (physics.settings.activeModel !== prevModel) {
        lastTrackedModel = physics.settings.activeModel;
        runAutoStoryCheck(prevModel);
      }
      break;
    }
    case 'host:petClick':
      petScene.interruptForUserInput();
      applyStoryCommand(
        storyEngine.handlePetClick(
          physics.settings.activeModel,
          msg.zone,
          msg.localX,
          physics.settings.flipHorizontal
        )
      );
      break;
    case 'host:storyCommand':
      if (msg.action === 'random') {
        applyStoryCommand(
          storyEngine.triggerRandomScenario(physics.settings.activeModel, {
            kpm: physics.kpm,
            freqMode: physics.settings.storyFrequency,
          })
        );
      } else if (msg.action === 'openCatalog') {
        storyHud.openDrawer(
          storyEngine,
          physics.settings.activeModel,
          physics.settings.isEnglish,
          'episodes',
          physics.settings.storyFrequency,
          physics.settings.flipHorizontal
        );
      } else if (msg.action === 'resetProgress') {
        storyEngine.resetProgress();
        storyHud.hideCard();
        storyHud.syncContext(
          storyEngine,
          physics.settings.activeModel,
          physics.settings.isEnglish,
          physics.settings.storyFrequency,
          physics.settings.flipHorizontal
        );
      } else if (msg.action === 'playClip' && msg.clipId) {
        const meta = getClipCatalogEntry(msg.clipId);
        storyEngine.recordExternalClip(msg.clipId);
        petScene.playClip(msg.clipId, {
          durationSec: meta.previewDurationSec,
          target: msg.targetPersona,
        });
      } else if (msg.action === 'playDuoChoreo' && msg.duoId) {
        const duoId = msg.duoId;
        void ensureDuoModeForChoreo()
          .then(() => {
            storyEngine.recordExternalDuoChoreo(duoId);
            petScene.playDuoChoreo(duoId, { interruptible: true });
          })
          .catch((err) => console.error('ensureDuoModeForChoreo failed:', err));
      }
      break;
    case 'host:demoBurst':
      physics.triggerDemoBurst();
      break;
    case 'host:resetStats':
      physics.resetTodayStats();
      break;
  }
}

if (webview) {
  webview.addEventListener('message', (ev) => handleHostMessage(ev.data));
} else {
  // Browser standalone preview & visual verification mode
  let lastX = 0;
  let lastY = 0;
  let lastT = performance.now();
  let downX = 0;
  let downY = 0;
  let downOnCharacter = false;

  window.addEventListener('keydown', (e) => {
    const meta = resolveKeyMeta(e.code, e.key.toUpperCase());
    petScene.onKeyEvent(e.code, meta.label, true, meta.hand);
  });
  window.addEventListener('keyup', (e) => {
    const meta = resolveKeyMeta(e.code, e.key.toUpperCase());
    petScene.onKeyEvent(e.code, meta.label, false, meta.hand);
  });
  window.addEventListener('mousemove', (e) => {
    const now = performance.now();
    const dt = Math.max(0.008, (now - lastT) / 1000);
    const vx = (e.clientX - lastX) / dt;
    const vy = (e.clientY - lastY) / dt;
    lastX = e.clientX;
    lastY = e.clientY;
    lastT = now;

    petScene.onCursorSample(
      e.clientX,
      e.clientY,
      0,
      0,
      window.innerWidth,
      window.innerHeight,
      vx,
      vy
    );
    const nx = e.clientX / window.innerWidth;
    const ny = e.clientY / window.innerHeight;
    const duo = isDuoModel(physics.settings.activeModel);
    const insideHead = duo
      ? Math.hypot(nx - 0.28, ny - 0.36) < 0.16 || Math.hypot(nx - 0.72, ny - 0.36) < 0.16
      : Math.hypot(nx - 0.5, ny - 0.34) < 0.22;
    petScene.onHeadHover(nx, ny, insideHead);
  });
  window.addEventListener('mousedown', (e) => {
    const btn = e.button === 2 ? 'right' : e.button === 1 ? 'middle' : 'left';
    petScene.onMouseClick(btn, true);
    const target = e.target as HTMLElement | null;
    if (
      e.button === 0 &&
      target &&
      !target.closest('.browser-debug-bar') &&
      !target.closest('.story-drawer')
    ) {
      downX = e.clientX;
      downY = e.clientY;
      downOnCharacter = true;
    } else {
      downOnCharacter = false;
    }
  });
  window.addEventListener('mouseup', (e) => {
    const btn = e.button === 2 ? 'right' : e.button === 1 ? 'middle' : 'left';
    petScene.onMouseClick(btn, false);
    if (e.button === 0 && downOnCharacter && Math.hypot(e.clientX - downX, e.clientY - downY) < 6) {
      const nx = e.clientX / Math.max(1, window.innerWidth);
      const ny = e.clientY / Math.max(1, window.innerHeight);
      petScene.interruptForUserInput();
      applyStoryCommand(
        storyEngine.handlePetClick(
          physics.settings.activeModel,
          ny < 0.45 ? 'head' : 'body',
          nx,
          physics.settings.flipHorizontal
        )
      );
    }
    downOnCharacter = false;
  });

  const setPose = (pose: 'idle' | 'typing' | 'pet' | 'hunt' | 'sleep' | 'drag') => {
    petScene.stopClip(0.1);
    petScene.setDrag(false, 0, 0);
    physics.activeKeys.clear();
    if (pose === 'idle') {
      physics.wake();
      physics.huntIntensity.value = 0;
      physics.petIntensity.value = 0;
      physics.sleepIntensity.value = 0;
    } else if (pose === 'typing') {
      physics.triggerDemoBurst();
    } else if (pose === 'pet') {
      physics.triggerPetDemo();
    } else if (pose === 'hunt') {
      physics.wake();
      for (let i = 0; i < 12; i++) {
        petScene.onCursorSample(window.innerWidth * 0.75, window.innerHeight * 0.35, 0, 0, window.innerWidth, window.innerHeight, 3400, 1200);
        physics.step(1 / 60);
      }
      physics.pendingParticles.push({ kind: 'spark', nx: 0.5, ny: 0.15 });
    } else if (pose === 'sleep') {
      physics.lastActivityTime = physics.time - 60;
      for (let i = 0; i < 60; i++) physics.step(0.05);
      physics.pendingParticles.push({ kind: 'sleepZ', nx: 0.58, ny: 0.2, text: 'Z' });
    } else if (pose === 'drag') {
      petScene.setDrag(true, 16, -6);
      for (let i = 0; i < 20; i++) physics.step(1 / 60);
    }
  };

  const setModel = async (model: CharacterModelId) => {
    const prev = physics.settings.activeModel;
    physics.settings.activeModel = model;
    lastTrackedModel = model;
    await petScene.loadModel(model);
    storyHud.syncContext(
      storyEngine,
      model,
      physics.settings.isEnglish,
      physics.settings.storyFrequency,
      physics.settings.flipHorizontal
    );
    if (prev !== model && storyEngine.isOpen()) {
      storyEngine.close();
      storyHud.hideCard();
    }
  };

  window.__PET_DEBUG__ = {
    physics,
    story: storyEngine,
    setPose,
    setModel,
    playClip: (clipId, durationSec, target) =>
      petScene.playClip(clipId, {
        durationSec: durationSec ?? getClipCatalogEntry(clipId).previewDurationSec,
        target,
      }),
    playDuoChoreo: (duoId) => petScene.playDuoChoreo(duoId, { interruptible: true }),
    stopClip: () => petScene.stopClip(),
    triggerStory: (episodeId) =>
      applyStoryCommand(
        episodeId
          ? storyEngine.startEpisode(episodeId, physics.settings.activeModel)
          : storyEngine.startRandomEpisode(physics.settings.activeModel)
      ),
    triggerRandom: () =>
      applyStoryCommand(
        storyEngine.triggerRandomScenario(physics.settings.activeModel, {
          kpm: physics.kpm,
          freqMode: physics.settings.storyFrequency,
        })
      ),
    setFrequency: (freq) => {
      physics.settings.storyFrequency = freq;
      storyEngine.onFrequencyChange(Date.now(), freq);
      storyHud.syncContext(
        storyEngine,
        physics.settings.activeModel,
        physics.settings.isEnglish,
        freq,
        physics.settings.flipHorizontal
      );
    },
    openCatalog: (tab = 'episodes') =>
      storyHud.openDrawer(
        storyEngine,
        physics.settings.activeModel,
        physics.settings.isEnglish,
        tab,
        physics.settings.storyFrequency,
        physics.settings.flipHorizontal
      ),
  };

  const bar = document.createElement('div');
  bar.className = 'browser-debug-bar';
  bar.addEventListener('click', (e) => {
    if (e.target instanceof HTMLButtonElement) e.target.blur();
  });
  const toggleBarBtn = document.createElement('button');
  toggleBarBtn.className = 'debug-toggle-btn';
  toggleBarBtn.textContent = '▴';
  toggleBarBtn.title = '收起/展开调试栏';
  toggleBarBtn.onclick = () => {
    const collapsed = bar.classList.toggle('collapsed');
    toggleBarBtn.textContent = collapsed ? '🛠 调试' : '▴';
  };
  bar.append(toggleBarBtn);
  const modelOrder: CharacterModelId[] = ['chao_real', 'tripo', 'chaochao', 'jingjing', 'duo_real', 'duo_chibi'];
  const modelLabels: Record<CharacterModelId, string> = {
    chao_real: '模型: 超超 写实',
    tripo: '模型: 静静 新写实',
    chaochao: '模型: 超超 Q版',
    jingjing: '模型: 静静 Q版',
    duo_real: '模型: 双人 写实',
    duo_chibi: '模型: 双人 Q版',
  };
  const modelBtn = document.createElement('button');
  const syncModelBtnLabel = () => {
    modelBtn.textContent = modelLabels[physics.settings.activeModel];
  };
  syncModelBtnLabel();
  modelBtn.onclick = async () => {
    const idx = modelOrder.indexOf(physics.settings.activeModel);
    const next = modelOrder[(idx + 1) % modelOrder.length];
    await setModel(next);
    syncModelBtnLabel();
  };
  bar.append(modelBtn);

  const poses: Array<[string, 'idle' | 'typing' | 'pet' | 'hunt' | 'sleep' | 'drag']> = [
    ['待机 Idle', 'idle'],
    ['打字 Typing', 'typing'],
    ['摸头 Pet', 'pet'],
    ['激动 Hunt', 'hunt'],
    ['瞌睡 Sleep', 'sleep'],
    ['拖拽 Drag', 'drag'],
  ];
  for (const [label, key] of poses) {
    const btn = document.createElement('button');
    btn.textContent = label;
    btn.onclick = () => setPose(key);
    bar.append(btn);
  }
  const flipBtn = document.createElement('button');
  flipBtn.textContent = '镜像 Flip';
  flipBtn.onclick = () => {
    physics.settings.flipHorizontal = !physics.settings.flipHorizontal;
    petScene.applySettings();
    storyHud.syncContext(
      storyEngine,
      physics.settings.activeModel,
      physics.settings.isEnglish,
      physics.settings.storyFrequency,
      physics.settings.flipHorizontal
    );
  };
  const kb3dBtn = document.createElement('button');
  kb3dBtn.textContent = '3D键盘';
  kb3dBtn.onclick = () => {
    physics.settings.showKeyboard3d = !physics.settings.showKeyboard3d;
    petScene.applySettings();
  };
  let is3Q = false;
  const viewBtn = document.createElement('button');
  viewBtn.textContent = '视角 3/4';
  viewBtn.onclick = () => {
    is3Q = !is3Q;
    petScene.setCameraView(is3Q ? 'threeQuarter' : 'front');
  };
  const storyBtn = document.createElement('button');
  storyBtn.textContent = '🎲 随机互动';
  storyBtn.onclick = () =>
    applyStoryCommand(
      storyEngine.triggerRandomScenario(physics.settings.activeModel, {
        kpm: physics.kpm,
        freqMode: physics.settings.storyFrequency,
      })
    );

  const catalogBtn = document.createElement('button');
  catalogBtn.textContent = '📖 目录/动作';
  catalogBtn.onclick = () =>
    storyHud.openDrawer(
      storyEngine,
      physics.settings.activeModel,
      physics.settings.isEnglish,
      'episodes',
      physics.settings.storyFrequency
    );

  const shotBtn = document.createElement('button');
  shotBtn.textContent = '🏀 投篮';
  shotBtn.onclick = () => petScene.playClip('basketball_shot', { durationSec: 5.5, target: 'chaochao' });

  const duoDanceBtn = document.createElement('button');
  duoDanceBtn.textContent = '👥 双人舞';
  duoDanceBtn.onclick = () =>
    void ensureDuoModeForChoreo()
      .then(() => {
        syncModelBtnLabel();
        petScene.playDuoChoreo('duo_street_battle', { interruptible: true });
      })
      .catch((err) => console.error('ensureDuoModeForChoreo failed:', err));

  bar.append(flipBtn, kb3dBtn, viewBtn, storyBtn, catalogBtn, shotBtn, duoDanceBtn);
  document.body.append(bar);
}

petScene.start(physics.settings.activeModel).catch((err) => {
  console.error('Failed to initialize 3D desktop pet scene:', err);
});
