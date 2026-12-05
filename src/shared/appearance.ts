import { choice, integer, text } from './setting';

export const THEMES = ['system', 'dark', 'light'] as const;
export type ThemePreference = (typeof THEMES)[number];

/** Windows 11 system backdrops. `none` paints the app's own background. */
export const MATERIALS = ['none', 'mica', 'acrylic'] as const;
export type WindowMaterial = (typeof MATERIALS)[number];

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
  backdrop: choice(BACKDROPS, 'field'),
  backdropIntensity: integer(60, BACKDROP_INTENSITY),
  backdropDotSize: integer(4, BACKDROP_DOT_SIZE),
  backdropColor: choice(BACKDROP_COLORS, 'ink'),
  backdropPicture: choice(BACKDROP_PICTURES, 'peaks'),
  /** The person's own picture, already reduced to a small brightness map (never the file itself). */
  backdropOwnPicture: text('', 80_000),
};
