import type { CharacterModelId, DuoModelId, SoloModelId } from './types.ts';

export interface CameraViewPreset {
  pos: [number, number, number];
  target: [number, number, number];
}

export interface ModelProfile {
  id: SoloModelId;
  url: string;
  renderStyle: 'anime' | 'pbr';
  faceTexturePrefix?: string;
  hairSheenColor?: number;
  toneMappingExposure: number;
  cameraFront: CameraViewPreset;
  camera3Q: CameraViewPreset;
  keyboard: {
    y: number;
    z: number;
    tilt: number;
    scale: number;
    liftOffset: number;
  };
  ik: {
    leftPole: [number, number, number];
    rightPole: [number, number, number];
    maxStretch: number;
    palmLerp: number;
    clavPitch: number;
    clavYaw: number;
    handPitch: number;
    handRoll: number;
    fingerPitch: number;
    tapHandPitch: number;
    tapFingerPitch: number;
    deskLean: number;
  };
  hitCircles: {
    headOffsetY: number;
    headRadius: number;
    bodyRadius: number;
    legOffsetY: number;
    legRadius: number;
  };
}

export interface DuoLayoutPreset {
  id: DuoModelId;
  left: SoloModelId;
  right: SoloModelId;
  renderStyle: 'anime' | 'pbr';
  toneMappingExposure: number;
  spacingX: number;
  baseYaw: number;
  cameraFront: CameraViewPreset;
  camera3Q: CameraViewPreset;
}

export const MODEL_PROFILES: Record<SoloModelId, ModelProfile> = {
  jingjing: {
    id: 'jingjing',
    url: './models/jingjing.glb',
    renderStyle: 'anime',
    faceTexturePrefix: './textures/face_',
    toneMappingExposure: 1.0,
    cameraFront: {
      pos: [0, 0.65, 2.92],
      target: [0, 0.56, 0],
    },
    camera3Q: {
      pos: [1.25, 0.72, 2.58],
      target: [0, 0.50, 0.12],
    },
    keyboard: {
      y: 0.345,
      z: 0.295,
      tilt: 0.40,
      scale: 1.0,
      liftOffset: 0.005,
    },
    ik: {
      leftPole: [0.85, -0.3, -0.45],
      rightPole: [-0.85, -0.3, -0.45],
      maxStretch: 1.16,
      palmLerp: 0.35,
      clavPitch: -0.10,
      clavYaw: -0.20,
      handPitch: 0.14,
      handRoll: 0.12,
      fingerPitch: 0.22,
      tapHandPitch: 0.20,
      tapFingerPitch: 0.34,
      deskLean: 0.06,
    },
    hitCircles: {
      headOffsetY: 0.20,
      headRadius: 0.24,
      bodyRadius: 0.22,
      legOffsetY: -0.08,
      legRadius: 0.18,
    },
  },
  chaochao: {
    id: 'chaochao',
    url: './models/chaochao.glb',
    renderStyle: 'anime',
    faceTexturePrefix: './textures/chao_face_',
    toneMappingExposure: 1.0,
    cameraFront: {
      pos: [0, 0.65, 2.92],
      target: [0, 0.56, 0],
    },
    camera3Q: {
      pos: [1.25, 0.72, 2.58],
      target: [0, 0.50, 0.12],
    },
    keyboard: {
      y: 0.372,
      z: 0.228,
      tilt: 0.38,
      scale: 0.95,
      liftOffset: 0.005,
    },
    ik: {
      leftPole: [0.80, -0.35, -0.45],
      rightPole: [-0.80, -0.35, -0.45],
      maxStretch: 1.12,
      palmLerp: 0.70,
      clavPitch: -0.06,
      clavYaw: -0.10,
      handPitch: 0.10,
      handRoll: 0.10,
      fingerPitch: 0.0,
      tapHandPitch: 0.22,
      tapFingerPitch: 0.0,
      deskLean: 0.06,
    },
    hitCircles: {
      headOffsetY: 0.20,
      headRadius: 0.24,
      bodyRadius: 0.22,
      legOffsetY: -0.08,
      legRadius: 0.18,
    },
  },
  tripo: {
    id: 'tripo',
    url: './models/tripo_girl.glb',
    renderStyle: 'pbr',
    hairSheenColor: 0xd9a882,
    toneMappingExposure: 0.92,
    cameraFront: {
      pos: [0, 0.66, 2.86],
      target: [0, 0.57, 0],
    },
    camera3Q: {
      pos: [1.25, 0.78, 2.52],
      target: [0, 0.60, 0.10],
    },
    keyboard: {
      y: 0.640,
      z: 0.238,
      tilt: 0.36,
      scale: 0.92,
      liftOffset: 0.008,
    },
    ik: {
      leftPole: [0.55, -0.65, -0.52],
      rightPole: [-0.55, -0.65, -0.52],
      maxStretch: 1.04,
      palmLerp: 0.85,
      clavPitch: -0.05,
      clavYaw: -0.08,
      handPitch: 0.06,
      handRoll: 0.45,
      fingerPitch: 0.0,
      tapHandPitch: 0.16,
      tapFingerPitch: 0.0,
      deskLean: 0.04,
    },
    hitCircles: {
      headOffsetY: 0.10,
      headRadius: 0.19,
      bodyRadius: 0.20,
      legOffsetY: -0.16,
      legRadius: 0.18,
    },
  },
  chao_real: {
    id: 'chao_real',
    url: './models/chao_real.glb',
    renderStyle: 'pbr',
    hairSheenColor: 0xe2e8f4,
    toneMappingExposure: 0.92,
    cameraFront: {
      pos: [0, 0.66, 2.86],
      target: [0, 0.57, 0],
    },
    camera3Q: {
      pos: [1.25, 0.78, 2.52],
      target: [0, 0.60, 0.10],
    },
    keyboard: {
      y: 0.640,
      z: 0.240,
      tilt: 0.36,
      scale: 0.94,
      liftOffset: 0.008,
    },
    ik: {
      leftPole: [0.55, -0.65, -0.52],
      rightPole: [-0.55, -0.65, -0.52],
      maxStretch: 1.04,
      palmLerp: 0.85,
      clavPitch: -0.05,
      clavYaw: -0.08,
      handPitch: 0.06,
      handRoll: 0.45,
      fingerPitch: 0.0,
      tapHandPitch: 0.16,
      tapFingerPitch: 0.0,
      deskLean: 0.04,
    },
    hitCircles: {
      headOffsetY: 0.10,
      headRadius: 0.19,
      bodyRadius: 0.20,
      legOffsetY: -0.16,
      legRadius: 0.18,
    },
  },
};

export const DUO_PRESETS: Record<DuoModelId, DuoLayoutPreset> = {
  duo_real: {
    id: 'duo_real',
    left: 'chao_real',
    right: 'tripo',
    renderStyle: 'pbr',
    toneMappingExposure: 0.92,
    spacingX: 0.38,
    baseYaw: 0.12,
    cameraFront: {
      pos: [0, 0.66, 3.22],
      target: [0, 0.56, 0],
    },
    camera3Q: {
      pos: [1.45, 0.78, 2.95],
      target: [0, 0.56, 0.08],
    },
  },
  duo_chibi: {
    id: 'duo_chibi',
    left: 'chaochao',
    right: 'jingjing',
    renderStyle: 'anime',
    toneMappingExposure: 1.0,
    spacingX: 0.38,
    baseYaw: 0.12,
    cameraFront: {
      pos: [0, 0.64, 3.25],
      target: [0, 0.54, 0],
    },
    camera3Q: {
      pos: [1.45, 0.74, 2.98],
      target: [0, 0.52, 0.10],
    },
  },
};

export function getModelProfile(id: CharacterModelId | undefined): ModelProfile {
  if (id === 'duo_real') return MODEL_PROFILES.chao_real;
  if (id === 'duo_chibi') return MODEL_PROFILES.chaochao;
  return (id && MODEL_PROFILES[id as SoloModelId]) || MODEL_PROFILES.chao_real;
}
