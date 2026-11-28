import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { PetPhysics } from '../core/petPhysics.ts';

interface KeyDef {
  code: string;
  label: string;
  w: number;
  accent?: 'red' | 'gold' | 'mod';
}

const COMPACT_LAYOUT: KeyDef[][] = [
  [
    { code: 'Escape', label: 'ESC', w: 1, accent: 'red' },
    { code: 'Digit1', label: '1', w: 1 },
    { code: 'Digit2', label: '2', w: 1 },
    { code: 'Digit3', label: '3', w: 1 },
    { code: 'Digit4', label: '4', w: 1 },
    { code: 'Digit5', label: '5', w: 1 },
    { code: 'Digit6', label: '6', w: 1 },
    { code: 'Digit7', label: '7', w: 1 },
    { code: 'Digit8', label: '8', w: 1 },
    { code: 'Digit9', label: '9', w: 1 },
    { code: 'Digit0', label: '0', w: 1 },
    { code: 'Backspace', label: '⌫', w: 1.6, accent: 'mod' },
  ],
  [
    { code: 'Tab', label: 'TAB', w: 1.35, accent: 'mod' },
    { code: 'KeyQ', label: 'Q', w: 1 },
    { code: 'KeyW', label: 'W', w: 1 },
    { code: 'KeyE', label: 'E', w: 1 },
    { code: 'KeyR', label: 'R', w: 1 },
    { code: 'KeyT', label: 'T', w: 1 },
    { code: 'KeyY', label: 'Y', w: 1 },
    { code: 'KeyU', label: 'U', w: 1 },
    { code: 'KeyI', label: 'I', w: 1 },
    { code: 'KeyO', label: 'O', w: 1 },
    { code: 'KeyP', label: 'P', w: 1 },
    { code: 'Backslash', label: '\\', w: 1.25, accent: 'mod' },
  ],
  [
    { code: 'CapsLock', label: 'CAPS', w: 1.55, accent: 'mod' },
    { code: 'KeyA', label: 'A', w: 1 },
    { code: 'KeyS', label: 'S', w: 1 },
    { code: 'KeyD', label: 'D', w: 1 },
    { code: 'KeyF', label: 'F', w: 1 },
    { code: 'KeyG', label: 'G', w: 1 },
    { code: 'KeyH', label: 'H', w: 1 },
    { code: 'KeyJ', label: 'J', w: 1 },
    { code: 'KeyK', label: 'K', w: 1 },
    { code: 'KeyL', label: 'L', w: 1 },
    { code: 'Enter', label: '↵', w: 2.05, accent: 'red' },
  ],
  [
    { code: 'ShiftLeft', label: '⇧', w: 1.9, accent: 'mod' },
    { code: 'KeyZ', label: 'Z', w: 1 },
    { code: 'KeyX', label: 'X', w: 1 },
    { code: 'KeyC', label: 'C', w: 1 },
    { code: 'KeyV', label: 'V', w: 1 },
    { code: 'KeyB', label: 'B', w: 1 },
    { code: 'KeyN', label: 'N', w: 1 },
    { code: 'KeyM', label: 'M', w: 1 },
    { code: 'ShiftRight', label: '⇧', w: 1.4, accent: 'mod' },
    { code: 'ArrowUp', label: '↑', w: 1, accent: 'gold' },
    { code: 'Delete', label: 'DEL', w: 1.3, accent: 'mod' },
  ],
  [
    { code: 'ControlLeft', label: 'CTRL', w: 1.25, accent: 'mod' },
    { code: 'MetaLeft', label: 'WIN', w: 1.1, accent: 'mod' },
    { code: 'AltLeft', label: 'ALT', w: 1.1, accent: 'mod' },
    { code: 'Space', label: '', w: 5.15, accent: 'gold' },
    { code: 'AltRight', label: 'ALT', w: 1, accent: 'mod' },
    { code: 'ArrowLeft', label: '←', w: 1, accent: 'gold' },
    { code: 'ArrowDown', label: '↓', w: 1, accent: 'gold' },
    { code: 'ArrowRight', label: '→', w: 1, accent: 'gold' },
  ],
];

interface KeyEntry {
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  baseY: number;
  press: number;
  diag: number;
}

const KEY_H = 0.014;

export class MiniKeyboard3D {
  group = new THREE.Group();
  private tiltGroup = new THREE.Group();
  private board = new THREE.Group();
  private keys = new Map<string, KeyEntry>();
  private trimMat: THREE.MeshStandardMaterial;
  private visibleScale = 1;
  private tmpColor = new THREE.Color();
  private basePosZ = 0.295; // backEdgeZ = 0.295 - 0.083 = 0.212 > jacket maxZ (0.194) => 0 clipping!
  private basePosY = 0.345;

  constructor() {
    const UNIT = 0.031;
    const GAP = 0.0036;
    const COLS_UNITS = 12.6;
    const rows = COMPACT_LAYOUT.length;
    const boardW = COLS_UNITS * UNIT;
    const boardD = rows * UNIT;

    const caseMesh = new THREE.Mesh(
      new RoundedBoxGeometry(boardW + 0.026, 0.022, boardD + 0.026, 3, 0.009),
      new THREE.MeshStandardMaterial({
        color: 0xf9f2e8,
        roughness: 0.42,
        metalness: 0.05,
      })
    );
    caseMesh.position.y = -0.01;
    caseMesh.receiveShadow = true;
    this.board.add(caseMesh);

    const caseOutline = new THREE.Mesh(
      new RoundedBoxGeometry(boardW + 0.032, 0.028, boardD + 0.032, 3, 0.011),
      new THREE.MeshBasicMaterial({ color: 0x4b2b22, side: THREE.BackSide })
    );
    caseOutline.position.y = -0.01;
    this.board.add(caseOutline);

    const plate = new THREE.Mesh(
      new THREE.BoxGeometry(boardW + 0.004, 0.004, boardD + 0.004),
      new THREE.MeshStandardMaterial({ color: 0x3b2622, roughness: 0.75, metalness: 0.08 })
    );
    plate.position.y = 0.001;
    this.board.add(plate);

    // Glowing accent bar along the viewer-facing edge
    this.trimMat = new THREE.MeshStandardMaterial({
      color: 0xd94e41,
      emissive: 0xd94e41,
      emissiveIntensity: 0.4,
      roughness: 0.35,
    });
    const trimBar = new THREE.Mesh(
      new RoundedBoxGeometry(boardW + 0.012, 0.004, 0.006, 2, 0.002),
      this.trimMat
    );
    trimBar.position.set(0, -0.004, -(boardD / 2 + 0.01));
    this.board.add(trimBar);

    const atlas = this.createLegendAtlas(COMPACT_LAYOUT);
    const legendTex = new THREE.CanvasTexture(atlas.canvas);
    legendTex.colorSpace = THREE.SRGBColorSpace;
    const legendMat = new THREE.MeshBasicMaterial({
      map: legendTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });

    const geoCache = new Map<string, RoundedBoxGeometry>();
    const colorMap: Record<string, number> = {
      base: 0xfffaf4,
      mod: 0xece1d4,
      red: 0xe0584a,
      gold: 0xf5be4f,
    };

    COMPACT_LAYOUT.forEach((row, r) => {
      let x = -boardW / 2;
      row.forEach((k) => {
        const w = k.w * UNIT;
        const gk = k.w.toFixed(2);
        if (!geoCache.has(gk)) {
          geoCache.set(gk, new RoundedBoxGeometry(w - GAP, KEY_H, UNIT - GAP, 2, 0.0038));
        }

        const baseHex = colorMap[k.accent || 'base'];
        const mat = new THREE.MeshStandardMaterial({
          color: baseHex,
          roughness: 0.45,
          metalness: 0.02,
          emissive: new THREE.Color(0xff9b54),
          emissiveIntensity: 0,
        });

        const mesh = new THREE.Mesh(geoCache.get(gk), mat);
        mesh.receiveShadow = true;
        const baseY = KEY_H / 2 + 0.003;
        const posX = x + w / 2;
        const posZ = -boardD / 2 + r * UNIT + UNIT / 2;
        mesh.position.set(posX, baseY, posZ);

        const cell = atlas.cells.get(k.code);
        if (cell && k.label) {
          const pw = Math.min(w - GAP * 1.5, 0.024);
          const ph = UNIT * 0.56;
          const pg = new THREE.PlaneGeometry(pw, ph);
          const uv = pg.attributes.uv;
          for (let i = 0; i < uv.count; i++) {
            uv.setXY(i, cell.u + uv.getX(i) * cell.s, cell.v + uv.getY(i) * cell.s);
          }
          const lblMesh = new THREE.Mesh(pg, legendMat);
          lblMesh.rotation.x = -Math.PI / 2;
          lblMesh.position.y = KEY_H / 2 + 0.0006;
          mesh.add(lblMesh);
        }

        this.board.add(mesh);
        const diag = (posX / boardW + 0.5) * 0.72 + (posZ / boardD + 0.5) * 0.28;
        this.keys.set(k.code, { mesh, mat, baseY, press: 0, diag });
        x += w;
      });
    });

    // KuroCat orientation: rotate 180° around Y so Spacebar is closest to Jingjing,
    // WASD aligns under Left hand (+X), and JKL/Enter aligns under Right hand (-X).
    this.board.rotation.y = Math.PI;
    this.tiltGroup.add(this.board);
    this.tiltGroup.position.set(0, this.basePosY, this.basePosZ);
    this.tiltGroup.rotation.x = 0.40;
    this.group.add(this.tiltGroup);
  }

  private createLegendAtlas(layout: KeyDef[][]) {
    const COLS = 8;
    const CELL = 128;
    const canvas = document.createElement('canvas');
    canvas.width = COLS * CELL;
    canvas.height = COLS * CELL;
    const g = canvas.getContext('2d')!;
    g.clearRect(0, 0, canvas.width, canvas.height);
    g.textAlign = 'center';
    g.textBaseline = 'middle';

    const cells = new Map<string, { u: number; v: number; s: number }>();
    let idx = 0;
    for (const row of layout) {
      for (const k of row) {
        if (!k.label) continue;
        const col = idx % COLS;
        const rowIdx = Math.floor(idx / COLS);
        const cx = col * CELL + CELL / 2;
        const cy = rowIdx * CELL + CELL / 2;
        const single = k.label.length === 1;
        g.font = single
          ? '700 60px -apple-system, "Segoe UI", sans-serif'
          : '700 34px -apple-system, "Segoe UI", sans-serif';
        g.fillStyle = k.accent === 'red' ? '#fff8f0' : '#4a352c';
        g.fillText(k.label, cx, cy);
        cells.set(k.code, {
          u: col / COLS,
          v: 1 - (rowIdx + 1) / COLS,
          s: 1 / COLS,
        });
        idx++;
      }
    }
    return { canvas, cells };
  }

  getKeySurfaceWorldPos(
    code: string,
    fallbackCode: string,
    out: THREE.Vector3,
    liftOffset = 0.012
  ): THREE.Vector3 {
    const entry = this.keys.get(code) || this.keys.get(fallbackCode);
    if (!entry) {
      out.set(fallbackCode === 'KeyD' ? 0.09 : -0.09, this.basePosY + 0.025, this.basePosZ);
      return out;
    }
    out.set(0, KEY_H * 0.5 + liftOffset, 0).applyMatrix4(entry.mesh.matrixWorld);
    return out;
  }

  getRestHandWorldPos(side: 'left' | 'right', out: THREE.Vector3, liftOffset = 0.014): THREE.Vector3 {
    return this.getKeySurfaceWorldPos(
      side === 'left' ? 'KeyD' : 'KeyK',
      side === 'left' ? 'KeyD' : 'KeyK',
      out,
      liftOffset
    );
  }

  setPlacement(opts: { y: number; z: number; tilt: number; scale: number }): void {
    this.basePosY = opts.y;
    this.basePosZ = opts.z;
    this.tiltGroup.position.set(0, opts.y, opts.z);
    this.tiltGroup.rotation.x = opts.tilt;
    this.board.scale.setScalar(opts.scale);
    this.group.updateMatrixWorld(true);
  }

  update(dt: number, physics: PetPhysics): void {
    const targetScale = physics.settings.showKeyboard3d && !physics.isPlayingFullBodyClip ? 1 : 0;
    this.visibleScale += (targetScale - this.visibleScale) * Math.min(1, dt * 14);
    this.group.visible = this.visibleScale > 0.02;
    if (!this.group.visible) return;

    this.group.scale.setScalar(this.visibleScale);
    const floatY = Math.sin(physics.time * 2.4) * 0.002 + physics.bodyBounceY.value * 0.25;
    this.tiltGroup.position.y = this.basePosY + floatY;
    this.tiltGroup.rotation.z = physics.bodyLeanX.value * 0.14;

    const marqueeOn = physics.settings.showMarquee;
    const phase = physics.marqueePhase;
    const baseHue = (physics.time * 0.22) % 1;

    if (marqueeOn) {
      this.tmpColor.setHSL((baseHue + phase) % 1, 0.85, 0.62);
      this.trimMat.emissive.copy(this.tmpColor);
      this.trimMat.emissiveIntensity = 0.45 + physics.marqueeBoost.value * 0.7;
    } else {
      this.trimMat.emissive.setHex(0xd94e41);
      this.trimMat.emissiveIntensity = 0.28;
    }

    for (const [code, k] of this.keys) {
      const isDown = physics.activeKeys.has(code);
      const targetPress = isDown ? 1 : 0;
      k.press += (targetPress - k.press) * Math.min(1, dt * (isDown ? 40 : 20));
      k.mesh.position.y = k.baseY - k.press * 0.007;

      let glow = k.press * 1.25;
      if (marqueeOn) {
        let d = Math.abs(k.diag - phase);
        if (d > 0.5) d = 1 - d;
        const band = Math.max(0, 1 - d / (0.14 + physics.marqueeBoost.value * 0.08));
        if (band > 0.02) {
          this.tmpColor.setHSL((baseHue + k.diag * 0.35) % 1, 0.9, 0.62);
          k.mat.emissive.lerp(this.tmpColor, 0.8);
          glow = Math.max(glow, band * (0.38 + physics.marqueeBoost.value * 0.55));
        } else if (k.press > 0.02) {
          k.mat.emissive.setHex(0xffb703);
        }
      } else {
        k.mat.emissive.setHex(0xffb703);
      }
      k.mat.emissiveIntensity = glow;
    }

    this.group.updateMatrixWorld(true);
  }
}
