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

function readSettings(): AppearanceSettings {
  return {
    theme: getSetting('appearance.theme'),
    material: getSetting('appearance.material'),
    accent: getSetting('appearance.accent'),
    accentColor: getSetting('appearance.accentColor'),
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
  let changed = false;
  for (const [name, value] of Object.entries(attributes) as [AppearanceAttribute, string][]) {
    if (root.dataset[name] === value) continue;
    root.dataset[name] = value;
    changed = true;
    if (REPAINTS.has(name)) repaint = true;
  }
  for (const [name, value] of Object.entries(properties) as [AppearanceProperty, string | null][]) {
    if (root.style.getPropertyValue(name) === (value ?? '')) continue;
    if (value === null) root.style.removeProperty(name);
    else root.style.setProperty(name, value);
    changed = true;
    if (name === '--seed-accent' || name === '--contrast-k') repaint = true;
  }
  root.lang = getSetting('general.language');

  if (repaint) skipTransitionsOnce();
  if (changed) bridge.window.setChrome(readChrome());
}

function skipTransitionsOnce(): void {
  root.dataset.switching = '';
  requestAnimationFrame(() => requestAnimationFrame(() => delete root.dataset.switching));
}

let installed = false;

/** Tracks what CSS cannot see: the last input device and whether the window is active. */
function installTrackers(): void {
  if (installed) return;
  installed = true;
  const setInput = (input: 'key' | 'pointer'): void => {
    if (root.dataset.input !== input) root.dataset.input = input;
  };
  setInput('pointer');
  window.addEventListener('keydown', () => setInput('key'), { capture: true });
  window.addEventListener('pointerdown', () => setInput('pointer'), { capture: true });
  // The scrim of a dialog reaches the caption buttons, which the system draws: they are told.
  onModalChange(({ veiled }) => {
    if (veiled) root.dataset.veiled = '';
    else delete root.dataset.veiled;
    bridge.window.setChrome(readChrome());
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
  const family = getComputedStyle(root).fontFamily.split(',')[0]?.trim() ?? '';
  const fonts = Promise.all(
    ['400', '500', '600'].map((weight) => document.fonts.load(`${weight} 13px ${family}`)),
  );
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

/** Resolves tokens to concrete colors and sizes the native side understands. */
function readChrome(): WindowChrome {
  const probe = document.createElement('div');
  probe.style.position = 'absolute';
  probe.style.visibility = 'hidden';
  probe.style.height = 'var(--titlebar-h)';
  root.append(probe);
  const color = (token: string): string => {
    probe.style.color = `var(${token})`;
    return toRgba(getComputedStyle(probe).color);
  };
  const chrome: WindowChrome = {
    overlayColor: color('--native-caption-bg'),
    symbolColor: color('--native-caption-fg'),
    backgroundColor: color('--native-window-bg'),
    overlayHeight: probe.getBoundingClientRect().height,
  };
  probe.remove();
  return chrome;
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
