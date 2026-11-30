export type SoloModelId = 'chao_real' | 'chaochao' | 'jingjing' | 'tripo';
export type DuoModelId = 'duo_real' | 'duo_chibi';
export type CharacterModelId = SoloModelId | DuoModelId;

export function isDuoModel(id: CharacterModelId | undefined): id is DuoModelId {
  return id === 'duo_real' || id === 'duo_chibi';
}

export type StoryFrequencyMode = 'lively' | 'normal' | 'quiet';

export type DuoChoreoId =
  | 'duo_street_battle'
  | 'duo_court_cheer'
  | 'duo_boss_panic'
  | 'duo_overtime_ko'
  | 'duo_tag_boxing'
  | 'duo_greet_sync'
  | 'duo_grind_sprint'
  | 'duo_banter_comedy';

export type StoryClipId =
  | 'basketball_shot'
  | 'crossover_dribble'
  | 'dance_01'
  | 'box_01'
  | 'box_02'
  | 'fire'
  | 'dig'
  | 'defeat_03'
  | 'clap'
  | 'greet_02'
  | 'dance_03'
  | 'complain_02'
  | 'frustrated_02'
  | 'afraid'
  | 'cry'
  | 'freaky';

export type StoryEmoteId = 'nod' | 'shake' | 'jump' | 'cheer' | 'shy' | 'leanIn';

export type QualityMode = 'auto' | 'high' | 'medium' | 'low';

export interface PetSettings {
  activeModel: CharacterModelId;
  quality: QualityMode;
  scale: number;
  flipHorizontal: boolean;
  alwaysOnTop: boolean;
  fullClickThrough: boolean;
  showKeyboard3d: boolean;
  showKeyBadges: boolean;
  showMiniKeyboard: boolean;
  showMarquee: boolean;
  showStats: boolean;
  enablePetting: boolean;
  enableHunting: boolean;
  enableSleep: boolean;
  enableDragPhysics: boolean;
  enableStories: boolean;
  storyFrequency: StoryFrequencyMode;
  isEnglish: boolean;
}

export const DEFAULT_SETTINGS: PetSettings = {
  activeModel: 'chao_real',
  quality: 'auto',
  scale: 1.0,
  flipHorizontal: false,
  alwaysOnTop: true,
  fullClickThrough: false,
  showKeyboard3d: true,
  showKeyBadges: true,
  showMiniKeyboard: true,
  showMarquee: true,
  showStats: true,
  enablePetting: true,
  enableHunting: true,
  enableSleep: true,
  enableDragPhysics: true,
  enableStories: true,
  storyFrequency: 'normal',
  isEnglish: false,
};

export interface HitCircle {
  x: number;
  y: number;
  r: number;
  zone: 'head' | 'body';
}

export interface HitRect {
  x: number;
  y: number;
  w: number;
  h: number;
  zone: 'hud' | 'story';
}

export interface HitMask {
  circles: HitCircle[];
  rects: HitRect[];
}

export type HandZone = 'left' | 'right' | 'center';

export type InputKeyMessage = {
  type: 'input:key';
  code: string;
  label: string;
  down: boolean;
  hand: HandZone;
  activeCount: number;
  todayKeys: number;
};

export type InputMouseMessage = {
  type: 'input:mouse';
  button: 'left' | 'right' | 'middle';
  down: boolean;
};

export type InputCursorPayload = {
  screenX: number;
  screenY: number;
  winX: number;
  winY: number;
  winW: number;
  winH: number;
  vx: number;
  vy: number;
};

export type HostToWebMessage =
  | InputKeyMessage
  | InputMouseMessage
  | { type: 'input:batch'; events: Array<InputKeyMessage | InputMouseMessage> }
  | { type: 'input:tick'; events: Array<InputKeyMessage | InputMouseMessage>; cursor: InputCursorPayload | null }
  | { type: 'host:visibility'; visible: boolean }
  | {
      type: 'input:cursor';
      screenX: number;
      screenY: number;
      winX: number;
      winY: number;
      winW: number;
      winH: number;
      vx: number;
      vy: number;
    }
  | {
      type: 'host:drag';
      dragging: boolean;
      dx: number;
      dy: number;
    }
  | {
      type: 'host:petHover';
      localX: number;
      localY: number;
      inside: boolean;
    }
  | {
      type: 'host:settings';
      settings: Partial<PetSettings>;
      todayKeys?: number;
      petCount?: number;
      storyStateJson?: string;
    }
  | {
      type: 'host:petClick';
      zone: 'head' | 'body' | 'hud';
      localX: number;
      localY: number;
    }
  | {
      type: 'host:storyCommand';
      action: 'random' | 'openCatalog' | 'resetProgress' | 'playClip' | 'playDuoChoreo';
      clipId?: StoryClipId;
      duoId?: DuoChoreoId;
      targetPersona?: 'chaochao' | 'jingjing' | 'both';
    }
  | {
      type: 'host:demoBurst';
    }
  | {
      type: 'host:resetStats';
    };

export type WebToHostMessage =
  | { type: 'pet:ready' }
  | { type: 'pet:hitMask'; mask: HitMask }
  | { type: 'pet:statsSync'; todayKeys: number; petCount: number }
  | { type: 'pet:storySave'; stateJson: string }
  | { type: 'pet:setFrequency'; frequency: StoryFrequencyMode }
  | { type: 'pet:setModel'; model: CharacterModelId };
