/**
 * Keys an agent can press, as the page's debugger expects them: the DOM `key`
 * and `code`, the Windows virtual key code, and the text a key types.
 */

export interface KeyDefinition {
  readonly key: string;
  readonly code: string;
  readonly keyCode: number;
  readonly text?: string;
}

const NAMED: Readonly<Record<string, KeyDefinition>> = {
  enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
  escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
  delete: { key: 'Delete', code: 'Delete', keyCode: 46 },
  space: { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
  arrowup: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  arrowdown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  arrowleft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  arrowright: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  home: { key: 'Home', code: 'Home', keyCode: 36 },
  end: { key: 'End', code: 'End', keyCode: 35 },
  pageup: { key: 'PageUp', code: 'PageUp', keyCode: 33 },
  pagedown: { key: 'PageDown', code: 'PageDown', keyCode: 34 },
  insert: { key: 'Insert', code: 'Insert', keyCode: 45 },
};

const ALIASES: Readonly<Record<string, string>> = {
  return: 'enter',
  esc: 'escape',
  up: 'arrowup',
  down: 'arrowdown',
  left: 'arrowleft',
  right: 'arrowright',
  del: 'delete',
  ' ': 'space',
  spacebar: 'space',
};

/** Modifier bits as the debugger counts them. */
export const MODIFIERS: Readonly<Record<string, { bit: number; def: KeyDefinition }>> = {
  alt: { bit: 1, def: { key: 'Alt', code: 'AltLeft', keyCode: 18 } },
  control: { bit: 2, def: { key: 'Control', code: 'ControlLeft', keyCode: 17 } },
  meta: { bit: 4, def: { key: 'Meta', code: 'MetaLeft', keyCode: 91 } },
  shift: { bit: 8, def: { key: 'Shift', code: 'ShiftLeft', keyCode: 16 } },
};

const MODIFIER_ALIASES: Readonly<Record<string, string>> = {
  ctrl: 'control',
  cmd: 'meta',
  command: 'meta',
  win: 'meta',
  option: 'alt',
};

export interface Chord {
  readonly modifiers: readonly string[];
  readonly key: KeyDefinition;
}

/** Parses `Enter`, `Control+A`, `Shift+Tab`, `a`. Returns an error message when it cannot. */
export function parseChord(text: string): Chord | string {
  const parts = text
    .split('+')
    .map((part) => part.trim())
    .filter((part, index, all) => part !== '' || index === all.length - 1);
  if (parts.length === 0) return 'No key given';
  const last = parts.at(-1) === '' ? '+' : (parts.at(-1) as string);
  const modifiers: string[] = [];
  for (const raw of parts.slice(0, -1)) {
    const name = MODIFIER_ALIASES[raw.toLowerCase()] ?? raw.toLowerCase();
    if (MODIFIERS[name] === undefined)
      return `Unknown modifier "${raw}" (use Control, Shift, Alt or Meta)`;
    modifiers.push(name);
  }
  const key = keyDefinition(last);
  if (key === null) return `Unknown key "${last}"`;
  return { modifiers, key };
}

function keyDefinition(text: string): KeyDefinition | null {
  const lower = text.toLowerCase();
  const named = NAMED[ALIASES[lower] ?? lower];
  if (named !== undefined) return named;
  const fn = /^f([1-9]|1[0-2])$/.exec(lower);
  if (fn?.[1] !== undefined) {
    const n = Number(fn[1]);
    return { key: `F${n}`, code: `F${n}`, keyCode: 111 + n };
  }
  if ([...text].length !== 1) return null;
  if (/^[a-z]$/i.test(text)) {
    return {
      key: text,
      code: `Key${text.toUpperCase()}`,
      keyCode: text.toUpperCase().charCodeAt(0),
      text,
    };
  }
  if (/^[0-9]$/.test(text)) {
    return { key: text, code: `Digit${text}`, keyCode: text.charCodeAt(0), text };
  }
  return { key: text, code: '', keyCode: 0, text };
}
