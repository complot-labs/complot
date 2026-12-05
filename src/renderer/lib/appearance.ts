import { useLayoutEffect, useSyncExternalStore } from 'react';
import type { WindowChrome } from '../../shared/bridge';
import { bridge } from './bridge';
import { useSetting } from './settings';

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const subscribeScheme = (listener: () => void): (() => void) => {
  darkQuery.addEventListener('change', listener);
  return () => darkQuery.removeEventListener('change', listener);
};

/**
 * Applies theme and material to `<html>` (`data-theme`, `data-material`), then
 * sends the native chrome its colors from the tokens. Runs before paint.
 */
export function useAppearance(): void {
  const preference = useSetting('appearance.theme');
  const material = useSetting('appearance.material');
  const systemDark = useSyncExternalStore(subscribeScheme, () => darkQuery.matches);
  const theme = preference === 'system' ? (systemDark ? 'dark' : 'light') : preference;
  const language = useSetting('general.language');

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.dataset.material = material;
    root.lang = language;
    bridge.window.setChrome(readChrome());
  }, [theme, material, language]);
}

/** Resolves tokens to concrete colors and sizes the native side understands. */
function readChrome(): WindowChrome {
  const probe = document.createElement('div');
  probe.style.position = 'absolute';
  probe.style.visibility = 'hidden';
  probe.style.height = 'var(--titlebar-h)';
  document.body.append(probe);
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

const canvas = document.createElement('canvas');
canvas.width = 1;
canvas.height = 1;
const paint = canvas.getContext('2d', { willReadFrequently: true });

/** Any CSS color (including color-mix and color()) to `rgba(r, g, b, a)`. */
function toRgba(css: string): string {
  if (paint === null) return css;
  paint.clearRect(0, 0, 1, 1);
  paint.fillStyle = css;
  paint.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 0] = paint.getImageData(0, 0, 1, 1).data;
  return `rgba(${r}, ${g}, ${b}, ${Math.round((a / 255) * 1000) / 1000})`;
}
