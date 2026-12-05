import type {
  AccentPreference,
  DiffPalette,
  FontPreference,
  MotionPreference,
  ThemePreference,
  WindowMaterial,
} from '../../shared/appearance';

/**
 * The pure half of the theme runtime: appearance settings plus what the system
 * reports, resolved to the attributes and custom properties `tokens.css`
 * reads on `<html>`. No DOM here, so it is unit-tested as plain logic.
 */

export interface AppearanceSettings {
  readonly theme: ThemePreference;
  readonly material: WindowMaterial;
  readonly accent: AccentPreference;
  readonly accentColor: string;
  readonly contrast: number;
  readonly font: FontPreference;
  readonly fontFamily: string;
  readonly textSize: number;
  readonly reducedMotion: MotionPreference;
  readonly glass: boolean;
  readonly diffPalette: DiffPalette;
}

export interface SystemAppearance {
  /** `prefers-color-scheme: dark`. */
  readonly dark: boolean;
  /** `prefers-reduced-motion: reduce`. */
  readonly reducedMotion: boolean;
  /** `prefers-reduced-transparency: reduce` (on Windows: "Transparency effects" is off). */
  readonly reducedTransparency: boolean;
  /** The window is the active one. */
  readonly active: boolean;
}

export interface ResolvedAppearance {
  /** `data-*` attributes of `<html>`, by name without the prefix. */
  readonly attributes: Readonly<Record<AppearanceAttribute, string>>;
  /** Custom properties of `<html>`; `null` removes the override so the stylesheet value applies. */
  readonly properties: Readonly<Record<AppearanceProperty, string | null>>;
}

export type AppearanceAttribute =
  | 'theme'
  | 'material'
  | 'accent'
  | 'font'
  | 'glass'
  | 'motion'
  | 'diff'
  | 'active';

export type AppearanceProperty =
  | '--contrast-k'
  | '--text-scale'
  | '--seed-accent'
  | '--on-accent'
  | '--font-ui';

/** Each contrast step multiplies the quiet grays and the hairline by this. */
export const CONTRAST_STEP = 1.12;

const FALLBACK_STACK = '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif';

export function resolveAppearance(
  settings: AppearanceSettings,
  system: SystemAppearance,
): ResolvedAppearance {
  const theme = settings.theme === 'system' ? (system.dark ? 'dark' : 'light') : settings.theme;
  const reduce =
    settings.reducedMotion === 'system' ? system.reducedMotion : settings.reducedMotion === 'on';
  const family = settings.fontFamily.trim();
  // A custom font without a family is not a choice yet: keep the default.
  const font = settings.font === 'custom' && family === '' ? 'default' : settings.font;
  const custom = settings.accent === 'custom';

  return {
    attributes: {
      theme,
      material: settings.material,
      accent: settings.accent,
      font,
      // The system's wish for less transparency wins over the setting, which stays as the person left it.
      glass: settings.glass && !system.reducedTransparency ? 'on' : 'off',
      motion: reduce ? 'reduce' : 'full',
      diff: settings.diffPalette,
      active: system.active ? 'true' : 'false',
    },
    properties: {
      '--contrast-k': settings.contrast === 0 ? null : contrastFactor(settings.contrast),
      '--text-scale': settings.textSize === 100 ? null : String(settings.textSize / 100),
      '--seed-accent': custom ? settings.accentColor : null,
      '--on-accent': custom ? onAccent(settings.accentColor) : null,
      '--font-ui': font === 'custom' ? `"${family}", ${FALLBACK_STACK}` : null,
    },
  };
}

export function contrastFactor(step: number): string {
  return (CONTRAST_STEP ** step).toFixed(4);
}

/** Relative luminance of `#rrggbb` (WCAG 2). */
export function luminance(hex: string): number {
  const channel = (offset: number): number => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

export function contrastRatio(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/** Black or white, whichever reads better on the accent. */
export function onAccent(accent: string): '#000000' | '#ffffff' {
  return contrastRatio(accent, '#000000') >= contrastRatio(accent, '#ffffff')
    ? '#000000'
    : '#ffffff';
}
