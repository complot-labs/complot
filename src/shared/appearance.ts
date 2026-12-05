import { choice, flag, integer, type SettingSpec, text } from './setting';

export const THEMES = ['system', 'dark', 'light'] as const;
export type ThemePreference = (typeof THEMES)[number];

/**
 * Windows 11 system backdrops. `none` paints the app's own background
 * (Appearance → Window: Solid); `mica` is what the interface offers as
 * Translucent. `acrylic` stays a valid value for experiments and is not offered.
 */
export const MATERIALS = ['none', 'mica', 'acrylic'] as const;
export type WindowMaterial = (typeof MATERIALS)[number];
/** What Appearance → Window offers: Solid and Translucent. */
export const OFFERED_MATERIALS = ['none', 'mica'] as const satisfies readonly WindowMaterial[];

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

/** The dotted background of the empty thread. `still` has no script; `none` is nothing. */
export const BACKDROPS = ['field', 'matrix', 'picture', 'still', 'none'] as const;
export type BackdropVariant = (typeof BACKDROPS)[number];

/** What the dots of the backdrop are drawn in: the text color, or the accent. */
export const BACKDROP_COLORS = ['ink', 'accent'] as const;
export type BackdropColor = (typeof BACKDROP_COLORS)[number];

/** The picture of the `picture` backdrop: one that ships with the app, or the person's own. */
export const BACKDROP_PICTURES = ['peaks', 'tide', 'orbit', 'own'] as const;
export type BackdropPicture = (typeof BACKDROP_PICTURES)[number];

export const BACKDROP_INTENSITY = { min: 10, max: 100 } as const;
export const BACKDROP_DOT_SIZE = { min: 3, max: 5 } as const;

export const appearanceSettings = {
  theme: choice(THEMES, 'system'),
  material: choice(MATERIALS, 'none'),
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
  backdrop: choice(BACKDROPS, 'field'),
  backdropIntensity: integer(60, BACKDROP_INTENSITY),
  backdropDotSize: integer(4, BACKDROP_DOT_SIZE),
  backdropColor: choice(BACKDROP_COLORS, 'ink'),
  backdropPicture: choice(BACKDROP_PICTURES, 'peaks'),
  /** The person's own picture, already reduced to a small brightness map (never the file itself). */
  backdropOwnPicture: text('', 80_000),
};
