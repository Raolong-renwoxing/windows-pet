import type { HandZone } from './types.ts';

export interface KeyMeta {
  label: string;
  hand: HandZone;
}

const LEFT_LETTER_CODES = new Set([
  'KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT',
  'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG',
  'KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB',
]);

const LEFT_DIGIT_CODES = new Set(['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5']);

const SPECIAL_MAP: Record<string, KeyMeta> = {
  Space: { label: 'Space', hand: 'center' },
  Enter: { label: 'Enter', hand: 'right' },
  NumpadEnter: { label: 'Enter', hand: 'right' },
  Backspace: { label: '⌫', hand: 'right' },
  Tab: { label: 'Tab', hand: 'left' },
  Escape: { label: 'Esc', hand: 'left' },
  CapsLock: { label: 'Caps', hand: 'left' },
  ShiftLeft: { label: '⇧ L', hand: 'left' },
  ShiftRight: { label: '⇧ R', hand: 'right' },
  ControlLeft: { label: 'Ctrl', hand: 'left' },
  ControlRight: { label: 'Ctrl R', hand: 'right' },
  AltLeft: { label: 'Alt', hand: 'left' },
  AltRight: { label: 'Alt R', hand: 'right' },
  MetaLeft: { label: 'Win', hand: 'left' },
  MetaRight: { label: 'Win R', hand: 'right' },
  ArrowUp: { label: '↑', hand: 'right' },
  ArrowDown: { label: '↓', hand: 'right' },
  ArrowLeft: { label: '←', hand: 'right' },
  ArrowRight: { label: '→', hand: 'right' },
  Backquote: { label: '`', hand: 'left' },
  Minus: { label: '-', hand: 'right' },
  Equal: { label: '=', hand: 'right' },
  BracketLeft: { label: '[', hand: 'right' },
  BracketRight: { label: ']', hand: 'right' },
  Backslash: { label: '\\', hand: 'right' },
  Semicolon: { label: ';', hand: 'right' },
  Quote: { label: "'", hand: 'right' },
  Comma: { label: ',', hand: 'right' },
  Period: { label: '.', hand: 'right' },
  Slash: { label: '/', hand: 'right' },
  Delete: { label: 'Del', hand: 'right' },
  Insert: { label: 'Ins', hand: 'right' },
  Home: { label: 'Home', hand: 'right' },
  End: { label: 'End', hand: 'right' },
  PageUp: { label: 'PgUp', hand: 'right' },
  PageDown: { label: 'PgDn', hand: 'right' },
};

export function resolveKeyMeta(code: string, fallbackLabel?: string): KeyMeta {
  if (SPECIAL_MAP[code]) {
    return SPECIAL_MAP[code];
  }
  if (code.startsWith('Key') && code.length === 4) {
    return {
      label: code.slice(3),
      hand: LEFT_LETTER_CODES.has(code) ? 'left' : 'right',
    };
  }
  if (code.startsWith('Digit') && code.length === 6) {
    return {
      label: code.slice(5),
      hand: LEFT_DIGIT_CODES.has(code) ? 'left' : 'right',
    };
  }
  if (/^F([1-9]|1[0-2])$/.test(code)) {
    const n = Number(code.slice(1));
    return {
      label: code,
      hand: n <= 6 ? 'left' : 'right',
    };
  }
  if (code.startsWith('Numpad')) {
    return {
      label: code.slice(6),
      hand: 'right',
    };
  }
  return {
    label: fallbackLabel || code,
    hand: 'center',
  };
}
