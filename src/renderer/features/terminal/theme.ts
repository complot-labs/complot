import type { ITheme } from '@xterm/xterm';
import { createStore, type Store } from '../../lib/store';

/**
 * The terminal's colors, from the design tokens. xterm needs concrete colors,
 * so every value is resolved through the page (tokens are color-mix
 * expressions) and read back as rgba. The ANSI palette maps onto the state
 * colors: red = bad, green = ok, yellow = warn, blue = busy; magenta and cyan
 * are mixes of those; bright variants move toward the ink.
 */

const SOURCES: Readonly<Record<keyof ITheme & string, string>> = {
  background: 'var(--bg-inset)',
  foreground: 'var(--text)',
  cursor: 'var(--text)',
  cursorAccent: 'var(--bg-inset)',
  selectionBackground: 'var(--terminal-selection)',
  selectionInactiveBackground: 'var(--terminal-selection-inactive)',
  scrollbarSliderBackground: 'var(--fill-2)',
  scrollbarSliderHoverBackground: 'var(--fill-3)',
  scrollbarSliderActiveBackground: 'var(--fill-3)',
  black: 'var(--terminal-black)',
  red: 'var(--bad)',
  green: 'var(--ok)',
  yellow: 'var(--warn)',
  blue: 'var(--busy)',
  magenta: 'color-mix(in oklab, var(--bad) 50%, var(--busy))',
  cyan: 'color-mix(in oklab, var(--busy) 45%, var(--ok))',
  white: 'var(--text-2)',
  brightBlack: 'var(--text-3)',
  brightRed: 'color-mix(in oklab, var(--bad) 72%, var(--text))',
  brightGreen: 'color-mix(in oklab, var(--ok) 72%, var(--text))',
  brightYellow: 'color-mix(in oklab, var(--warn) 72%, var(--text))',
  brightBlue: 'color-mix(in oklab, var(--busy) 72%, var(--text))',
  brightMagenta:
    'color-mix(in oklab, color-mix(in oklab, var(--bad) 50%, var(--busy)) 72%, var(--text))',
  brightCyan:
    'color-mix(in oklab, color-mix(in oklab, var(--busy) 45%, var(--ok)) 72%, var(--text))',
  brightWhite: 'var(--text)',
} as Record<keyof ITheme & string, string>;

let canvas: CanvasRenderingContext2D | null | undefined;

/** Any CSS color (color-mix, color(), named) as `rgba(r, g, b, a)`. */
function toRgba(css: string): string {
  if (canvas === undefined) {
    const element = document.createElement('canvas');
    element.width = 1;
    element.height = 1;
    canvas = element.getContext('2d', { willReadFrequently: true });
  }
  if (canvas === null) return css;
  canvas.clearRect(0, 0, 1, 1);
  // design-guard: allow resets the probe so an unparsable color reads as black, not as the last one
  canvas.fillStyle = '#000';
  canvas.fillStyle = css;
  canvas.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 255] = canvas.getImageData(0, 0, 1, 1).data;
  return `rgba(${r}, ${g}, ${b}, ${Math.round((a / 255) * 1000) / 1000})`;
}

/** Reads the current theme from the page. */
export function readTheme(): ITheme {
  const probe = document.createElement('div');
  probe.className = 'terminal-theme-probe';
  probe.style.position = 'absolute';
  probe.style.visibility = 'hidden';
  document.body.append(probe);
  const theme: Record<string, string> = {};
  for (const [key, source] of Object.entries(SOURCES)) {
    probe.style.color = '';
    probe.style.color = source;
    theme[key] = toRgba(getComputedStyle(probe).color);
  }
  probe.remove();
  return theme as ITheme;
}

/** The design's monospace family, for when the setting leaves it empty. */
function designMonospace(): string {
  return (
    getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() || 'monospace'
  );
}

/** What the appearance gives a terminal: its colors and the code face. */
export interface TerminalLook {
  readonly colors: ITheme;
  readonly monospace: string;
}

function readLook(): TerminalLook {
  return { colors: readTheme(), monospace: designMonospace() };
}

/** The `<html>` attributes that carry the appearance (theme runtime in styles/theme.ts). */
const APPEARANCE_ATTRIBUTES = [
  'style',
  'class',
  'data-theme',
  'data-material',
  'data-accent',
  'data-font',
];

let lookStore: Store<TerminalLook> | null = null;

/**
 * The look as a store shared by every view, re-read when the appearance
 * changes; input-device and focus attributes do not cause a re-read.
 */
export function terminalLook(): Store<TerminalLook> {
  if (lookStore !== null) return lookStore;
  const store = createStore<TerminalLook>(readLook());
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      store.set(readLook());
    });
  }).observe(document.documentElement, { attributeFilter: APPEARANCE_ATTRIBUTES });
  lookStore = store;
  return store;
}
