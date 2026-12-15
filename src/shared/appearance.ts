import { type ChoiceSpec, choice, flag, integer, type SettingSpec, text } from './setting';

export const THEMES = ['system', 'dark', 'light'] as const;
export type ThemePreference = (typeof THEMES)[number];

/**
 * What the window is made of (Appearance → Window). Both are opaque: the
 * desktop never shows through the app. `translucent` is a material inside it:
 * the background reaches under the sidebar, which is frosted over it.
 */
export const MATERIALS = ['solid', 'translucent'] as const;
export type WindowMaterial = (typeof MATERIALS)[number];

/** The window material, reading the values of the system backdrops it replaced as their nearest. */
function windowMaterial(fallback: WindowMaterial): ChoiceSpec<WindowMaterial> {
  const spec = choice(MATERIALS, fallback);
  return {
    ...spec,
    parse: (value) => {
      if (value === 'none') return 'solid';
      if (value === 'mica' || value === 'acrylic') return 'translucent';
      return spec.parse(value);
    },
  };
}

/** `mono` is the ink itself; `custom` reads `appearance.accentColor`. */
export const ACCENTS = [
  'mono',
  'blue',
  'violet',
  'green',
  'amber',
  'coral',
  'rose',
  'teal',
  'custom',
] as const;
export type AccentPreference = (typeof ACCENTS)[number];

/** `custom` reads `appearance.fontFamily`, the name of an installed family. */
export const FONTS = ['default', 'inter', 'system', 'custom'] as const;
export type FontPreference = (typeof FONTS)[number];

/** Reduced motion: follow the system, or force it on or off. */
export const MOTION_PREFERENCES = ['system', 'on', 'off'] as const;
export type MotionPreference = (typeof MOTION_PREFERENCES)[number];

export const DIFF_PALETTES = ['standard', 'colorblind'] as const;
export type DiffPalette = (typeof DIFF_PALETTES)[number];

export const CONTRAST_RANGE = { min: -2, max: 2 } as const;
/** Percent of the root type size. */
export const TEXT_SIZE_RANGE = { min: 85, max: 125 } as const;
export const DEFAULT_CUSTOM_ACCENT = '#4c8dff';

/** `#rrggbb`, stored lowercase. */
function hexColor(fallback: string): SettingSpec<string> {
  return {
    default: fallback,
    parse: (value) =>
      typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : undefined,
  };
}

/** A font family name as the system lists it: no quotes or anything that could end a CSS value. */
function familyName(fallback: string): SettingSpec<string> {
  return {
    default: fallback,
    parse: (value) =>
      typeof value === 'string' && value.length <= 80 && !/["';{}()<>\\\n\r]/.test(value)
        ? value.trim()
        : undefined,
  };
}

/**
 * The background: one living grid of dots, on or off. It was once a choice of
 * kinds; every kind stored then reads as on, and the stored `none` as off.
 */
function backgroundSwitch(fallback: boolean): SettingSpec<boolean> {
  return {
    default: fallback,
    parse: (value) => {
      if (typeof value === 'boolean') return value;
      if (typeof value === 'string') return value !== 'none';
      return undefined;
    },
  };
}

/** What the background is: the glow that comes with the app, or the person's own picture. */
export const BACKDROP_KINDS = ['glow', 'picture'] as const;
export type BackdropKind = (typeof BACKDROP_KINDS)[number];

/** What the glow of the backdrop is drawn in: the text color, or the accent. */
export const BACKDROP_COLORS = ['ink', 'accent'] as const;
export type BackdropColor = (typeof BACKDROP_COLORS)[number];

export const BACKDROP_INTENSITY = { min: 10, max: 100 } as const;
export const BACKDROP_DOT_SIZE = { min: 3, max: 5 } as const;

export const appearanceSettings = {
  theme: choice(THEMES, 'system'),
  material: windowMaterial('solid'),
  accent: choice(ACCENTS, 'mono'),
  accentColor: hexColor(DEFAULT_CUSTOM_ACCENT),
  contrast: integer(0, CONTRAST_RANGE),
  font: choice(FONTS, 'default'),
  fontFamily: familyName(''),
  textSize: integer(100, TEXT_SIZE_RANGE),
  reducedMotion: choice(MOTION_PREFERENCES, 'system'),
  /** The material of everything that floats. Off is the solid look; the system can also turn it off. */
  glass: flag(true),
  diffPalette: choice(DIFF_PALETTES, 'standard'),
  backdrop: backgroundSwitch(true),
  backdropKind: choice(BACKDROP_KINDS, 'glow'),
  /** The stamp of the person's own picture, kept in the data folder; empty while there is none. */
  backdropPictureStamp: text('', 24),
  /** A press on the background swells its light there. */
  backdropInteractive: flag(true),
  backdropIntensity: integer(60, BACKDROP_INTENSITY),
  /** The size of the glow's grain, in pixels (stored under its first name). */
  backdropDotSize: integer(4, BACKDROP_DOT_SIZE),
  backdropColor: choice(BACKDROP_COLORS, 'ink'),
};
