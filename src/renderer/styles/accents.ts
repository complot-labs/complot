/**
 * The accent presets as concrete colors, for the few places that paint with
 * script and cannot read a custom property (a canvas, a color input). The
 * same values as `--accent-*` in tokens.css; the test keeps them in step.
 */
export const ACCENT_COLORS = {
  blue: '#4c8dff',
  violet: '#8f7cf7',
  green: '#3fcf8e',
  amber: '#f2a52b',
  coral: '#f26d4f',
  rose: '#ee5d8f',
  teal: '#2fc4bd',
} as const;

export type AccentColorId = keyof typeof ACCENT_COLORS;

/** A neutral mid gray for inputs that need some color before one is chosen. */
export const NEUTRAL_SWATCH = '#808080';
