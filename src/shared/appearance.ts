import { choice } from './setting';

export const THEMES = ['system', 'dark', 'light'] as const;
export type ThemePreference = (typeof THEMES)[number];

/** Windows 11 system backdrops. `none` paints the app's own background. */
export const MATERIALS = ['none', 'mica', 'acrylic'] as const;
export type WindowMaterial = (typeof MATERIALS)[number];

export const appearanceSettings = {
  theme: choice(THEMES, 'system'),
  material: choice(MATERIALS, 'none'),
};
