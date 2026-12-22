import { useLayoutEffect } from 'react';
import type { WindowChrome } from '../../shared/bridge';
import { bridge } from '../lib/bridge';
import { getSetting, useSetting } from '../lib/settings';
import { onModalChange } from '../ui/modal-state';
import {
  type AppearanceAttribute,
  type AppearanceProperty,
  type AppearanceSettings,
  resolveAppearance,
} from './appearance-model';

/**
 * The theme runtime. Applies every appearance setting to `<html>` live, with
 * no reload: `tokens.css` does the rest. It also tracks the two things CSS
 * cannot know by itself — whether the keyboard or the pointer was used last
 * (`data-input`) and whether the window is the active one (`data-active`) —
 * and sends the native chrome its colors from the tokens.
 */

const root = document.documentElement;
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
const transparencyQuery = window.matchMedia('(prefers-reduced-transparency: reduce)');

/** Appearance attributes that repaint everything: transitions are skipped for that frame. */
const REPAINTS: ReadonlySet<AppearanceAttribute> = new Set([
  'theme',
  'accent',
  'material',
  'glass',
]);

/**
 * What nothing the system draws depends on: the caption buttons and the window's own color come
 * from the surfaces and the inks, never from the accent, and are the same whether the window is
 * the active one or not. A change of only these is not read back for the native chrome (that
 * read forces a style and a layout of the whole page).
 */
const NOT_CHROME: ReadonlySet<string> = new Set([
  'accent',
  '--seed-accent',
  '--on-accent',
  'active',
]);

/**
 * A custom accent shown before it is stored: while the person drags the color, the window takes
 * the values as they come and the setting is written at a calm pace (`previewAccent`).
 */
let accentPreview: string | undefined;

function readSettings(): AppearanceSettings {
  return {
    theme: getSetting('appearance.theme'),
    material: getSetting('appearance.material'),
    accent: accentPreview === undefined ? getSetting('appearance.accent') : 'custom',
    accentColor: accentPreview ?? getSetting('appearance.accentColor'),
    contrast: getSetting('appearance.contrast'),
    font: getSetting('appearance.font'),
    fontFamily: getSetting('appearance.fontFamily'),
    textSize: getSetting('appearance.textSize'),
    reducedMotion: getSetting('appearance.reducedMotion'),
    glass: getSetting('appearance.glass'),
    diffPalette: getSetting('appearance.diffPalette'),
  };
}

/** Writes the resolved appearance to `<html>` and tells main the native colors. Cheap when nothing changed. */
export function applyAppearance(): void {
  const { attributes, properties } = resolveAppearance(readSettings(), {
    dark: darkQuery.matches,
    reducedMotion: motionQuery.matches,
    reducedTransparency: transparencyQuery.matches,
    active: document.hasFocus(),
  });

  let repaint = false;
  let chrome = false;
  const touched = (name: string): void => {
    if (!NOT_CHROME.has(name)) chrome = true;
  };
  for (const [name, value] of Object.entries(attributes) as [AppearanceAttribute, string][]) {
    if (root.dataset[name] === value) continue;
    // Transitions are off before the new palette lands, so nothing fades from the old one.
    if (REPAINTS.has(name) && !repaint) {
      repaint = true;
      skipTransitions();
    }
    root.dataset[name] = value;
    touched(name);
  }
  for (const [name, value] of Object.entries(properties) as [AppearanceProperty, string | null][]) {
    if (root.style.getPropertyValue(name) === (value ?? '')) continue;
    if ((name === '--seed-accent' || name === '--contrast-k') && !repaint) {
      repaint = true;
      skipTransitions();
    }
    if (value === null) root.style.removeProperty(name);
    else root.style.setProperty(name, value);
    touched(name);
  }
  root.lang = getSetting('general.language');

  if (chrome || readChromes === null) {
    readChromes = readChrome();
    sendChrome();
  }
}

/**
 * The closest two shown values of a dragged accent may be. A new accent recalculates the style of
 * every element (each token derives from it): about 8 ms on a small machine, more than a frame at
 * a high refresh rate. Taking at most one value in this time leaves the frames between free for
 * the picker itself, which moves under the pointer at the display's rate.
 */
const PREVIEW_MS = 48;
let previewShownAt = 0;
let previewTimer: ReturnType<typeof setTimeout> | undefined;

function showPreview(): void {
  previewTimer = undefined;
  previewShownAt = performance.now();
  applyAppearance();
}

/**
 * Shows a custom accent without storing it: the first value at once, a stream of them at most
 * every PREVIEW_MS and the last one always. `undefined` goes back to the stored accent at once.
 */
export function previewAccent(color: string | undefined): void {
  if (accentPreview === color) return;
  accentPreview = color;
  if (color === undefined) {
    clearTimeout(previewTimer);
    showPreview();
    return;
  }
  if (previewTimer !== undefined) return;
  const wait = previewShownAt + PREVIEW_MS - performance.now();
  if (wait <= 0) showPreview();
  else previewTimer = setTimeout(showPreview, wait);
}

/** The colors last handed to the system, so the same ones are never sent twice. */
let sentChrome = '';
/**
 * The native colors as the appearance makes them, plain and under a dialog's scrim: read
 * once per change of appearance, so a dialog that opens or closes only hands the system the
 * other pair, with nothing on the page restyled or read.
 */
let readChromes: { readonly plain: WindowChrome; readonly veiled: WindowChrome } | null = null;
let veiled = false;

function sendChrome(): void {
  if (readChromes === null) return;
  const chrome = veiled ? readChromes.veiled : readChromes.plain;
  const key = JSON.stringify(chrome);
  if (key === sentChrome) return;
  sentChrome = key;
  bridge.window.setChrome(chrome);
}

/** How long transitions stay off after the last repainting change: a color dragged sends many. */
const SWITCH_HOLD_MS = 120;
let switchRelease: ReturnType<typeof setTimeout> | undefined;
let switchTurn = 0;

/**
 * Turns transitions off for a repaint. Many repaints in a row (a color dragged) keep them off
 * until the last one has drawn, instead of switching every element's transitions off and on
 * again for each value: each switch is a style recalculation of the whole document.
 */
function skipTransitions(): void {
  const turn = ++switchTurn;
  if (root.dataset.switching === undefined) root.dataset.switching = '';
  clearTimeout(switchRelease);
  switchRelease = setTimeout(() => {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (turn === switchTurn) delete root.dataset.switching;
      }),
    );
  }, SWITCH_HOLD_MS);
}

let installed = false;

/** A key that writes in a field: nothing opens, moves or closes because of it. */
function writes(event: KeyboardEvent): boolean {
  if (event.ctrlKey || event.altKey || event.metaKey) return false;
  // These two open a list over the composer, which then appears at once.
  if (event.key === '/' || event.key === '@') return false;
  if (event.key.length > 1 && event.key !== 'Backspace' && event.key !== 'Shift') return false;
  const target = event.target;
  return (
    target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea'))
  );
}

/** After a key, a pointer that only drifts is not yet the person's hand going back to it. */
const DRIFT_MS = 300;
/** Made ready within this long, whether the window rests or not: a hand on its way takes longer. */
const AHEAD_MS = 60;

/**
 * Whether the keyboard or the pointer asked last (`data-input`). The mark sets the durations of
 * every movement, on the root: a change of it restyles every element of the window. So it is
 * made ready while nothing waits for it — a moment after the first letters written, or as the
 * pointer begins to move — and a press or a command only makes the change itself when it came
 * with no warning.
 */
function trackInput(): void {
  let last: 'key' | 'pointer' = 'pointer';
  let keyAt = Number.NEGATIVE_INFINITY;
  let ahead: number | undefined;
  const now = (): void => {
    if (ahead !== undefined) window.cancelIdleCallback(ahead);
    ahead = undefined;
    if (root.dataset.input !== last) root.dataset.input = last;
  };
  const soon = (): void => {
    if (root.dataset.input === last || ahead !== undefined) return;
    ahead = window.requestIdleCallback(now, { timeout: AHEAD_MS });
  };
  now();
  window.addEventListener(
    'keydown',
    (event) => {
      last = 'key';
      keyAt = event.timeStamp;
      if (writes(event)) soon();
      else now();
    },
    { capture: true },
  );
  window.addEventListener(
    'pointerdown',
    () => {
      last = 'pointer';
      now();
    },
    { capture: true },
  );
  window.addEventListener(
    'pointermove',
    (event) => {
      if (last === 'pointer' || event.timeStamp - keyAt < DRIFT_MS) return;
      if (event.movementX === 0 && event.movementY === 0) return;
      last = 'pointer';
      soon();
    },
    { capture: true, passive: true },
  );
}

/** Tracks what CSS cannot see: the last input device and whether the window is active. */
function installTrackers(): void {
  if (installed) return;
  installed = true;
  trackInput();
  // The scrim of a dialog reaches the caption buttons, which the system draws: they are told.
  // Only them: the page itself is not touched, so a dialog costs its own drawing and its scrim.
  onModalChange((state) => {
    veiled = state.veiled;
    sendChrome();
  });
  window.addEventListener('focus', applyAppearance);
  window.addEventListener('blur', applyAppearance);
  darkQuery.addEventListener('change', applyAppearance);
  motionQuery.addEventListener('change', applyAppearance);
  transparencyQuery.addEventListener('change', applyAppearance);
}

/**
 * Call once before the first render: applies the stored appearance and waits
 * (briefly) for the interface font, so the first frame the window shows is
 * already in the right theme and the right face.
 */
export async function prepareAppearance(timeoutMs = 800): Promise<void> {
  installTrackers();
  applyAppearance();
  const style = getComputedStyle(root);
  const first = (stack: string): string => stack.split(',')[0]?.trim() ?? '';
  const family = first(style.fontFamily);
  // The code face too: a path or a block of code in the conversation is on the first picture,
  // and a face that is not loaded yet draws nothing at all for that moment (`font-display: block`).
  const mono = first(style.getPropertyValue('--font-mono'));
  const fonts = Promise.all([
    ...['400', '500', '600'].map((weight) => document.fonts.load(`${weight} 13px ${family}`)),
    ...(mono === '' ? [] : [document.fonts.load(`400 13px ${mono}`)]),
  ]);
  await Promise.race([fonts, new Promise((done) => setTimeout(done, timeoutMs))]).catch(
    () => undefined,
  );
}

/** Keeps `<html>` in step with the appearance settings. Mount once, at the top of the app. */
export function useAppearance(): void {
  // Subscribing to each key is what makes a change apply live; the values are read in applyAppearance.
  const signature = [
    useSetting('appearance.theme'),
    useSetting('appearance.material'),
    useSetting('appearance.accent'),
    useSetting('appearance.accentColor'),
    useSetting('appearance.contrast'),
    useSetting('appearance.font'),
    useSetting('appearance.fontFamily'),
    useSetting('appearance.textSize'),
    useSetting('appearance.reducedMotion'),
    useSetting('appearance.glass'),
    useSetting('appearance.diffPalette'),
    useSetting('general.language'),
  ].join('|');

  // biome-ignore lint/correctness/useExhaustiveDependencies: the signature is the dependency; the effect reads the store
  useLayoutEffect(() => {
    installTrackers();
    applyAppearance();
  }, [signature]);
}

/** Whether a font family is installed: its text measures differently from both generic fallbacks. */
export function isFontInstalled(family: string): boolean {
  const context = probeCanvas.getContext('2d');
  if (context === null || family.trim() === '') return false;
  const sample = 'mmmmmmmmmmlli 0123456789';
  const width = (font: string): number => {
    context.font = `72px ${font}`;
    return context.measureText(sample).width;
  };
  return ['monospace', 'serif'].some(
    (generic) => width(`"${family}", ${generic}`) !== width(generic),
  );
}

/** Resolves tokens to concrete colors and sizes the native side understands, plain and veiled. */
function readChrome(): { readonly plain: WindowChrome; readonly veiled: WindowChrome } {
  const probe = document.createElement('div');
  probe.style.position = 'absolute';
  probe.style.visibility = 'hidden';
  probe.style.height = 'var(--titlebar-h)';
  root.append(probe);
  const color = (token: string): string => {
    probe.style.color = `var(${token})`;
    return toRgba(getComputedStyle(probe).color);
  };
  const plain: WindowChrome = {
    overlayColor: color('--native-caption-bg'),
    symbolColor: color('--native-caption-fg'),
    backgroundColor: color('--native-window-bg'),
    overlayHeight: probe.getBoundingClientRect().height,
  };
  const veiledChrome: WindowChrome = {
    ...plain,
    overlayColor: color('--native-caption-bg-veiled'),
    symbolColor: color('--native-caption-fg-veiled'),
  };
  probe.remove();
  return { plain, veiled: veiledChrome };
}

const probeCanvas = document.createElement('canvas');
probeCanvas.width = 1;
probeCanvas.height = 1;

/** Any CSS color (including color-mix and color()) to `rgba(r, g, b, a)`. */
function toRgba(css: string): string {
  const paint = probeCanvas.getContext('2d', { willReadFrequently: true });
  if (paint === null) return css;
  paint.clearRect(0, 0, 1, 1);
  paint.fillStyle = css;
  paint.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 0] = paint.getImageData(0, 0, 1, 1).data;
  return `rgba(${r}, ${g}, ${b}, ${Math.round((a / 255) * 1000) / 1000})`;
}
