import { describe, expect, it } from 'vitest';
import {
  type AppearanceSettings,
  contrastRatio,
  onAccent,
  resolveAppearance,
} from './appearance-model';

const defaults: AppearanceSettings = {
  theme: 'system',
  material: 'solid',
  accent: 'mono',
  accentColor: '#4c8dff',
  contrast: 0,
  font: 'default',
  fontFamily: '',
  textSize: 100,
  reducedMotion: 'system',
  glass: true,
  diffPalette: 'standard',
};
const system = { dark: true, reducedMotion: false, reducedTransparency: false, active: true };

describe('resolveAppearance', () => {
  it('follows the system for theme and motion, and leaves every override off by default', () => {
    const resolved = resolveAppearance(defaults, system);
    expect(resolved.attributes).toEqual({
      theme: 'dark',
      material: 'solid',
      accent: 'mono',
      font: 'default',
      glass: 'on',
      motion: 'full',
      diff: 'standard',
      active: 'true',
    });
    expect(Object.values(resolved.properties).every((value) => value === null)).toBe(true);
    expect(resolveAppearance(defaults, { ...system, dark: false }).attributes.theme).toBe('light');
    expect(resolveAppearance(defaults, { ...system, reducedMotion: true }).attributes.motion).toBe(
      'reduce',
    );
  });

  it('lets the person override the system', () => {
    const resolved = resolveAppearance(
      { ...defaults, theme: 'light', reducedMotion: 'off', glass: false },
      { dark: true, reducedMotion: true, reducedTransparency: false, active: false },
    );
    expect(resolved.attributes.theme).toBe('light');
    expect(resolved.attributes.motion).toBe('full');
    expect(resolved.attributes.glass).toBe('off');
    expect(resolved.attributes.active).toBe('false');
    expect(resolveAppearance({ ...defaults, reducedMotion: 'on' }, system).attributes.motion).toBe(
      'reduce',
    );
  });

  it('turns the glass off when the system asks for less transparency, whatever is stored', () => {
    const less = { ...system, reducedTransparency: true };
    expect(resolveAppearance(defaults, less).attributes.glass).toBe('off');
    expect(resolveAppearance({ ...defaults, glass: false }, less).attributes.glass).toBe('off');
    // The setting is only read: asking again without the system's wish gives the glass back.
    expect(resolveAppearance(defaults, system).attributes.glass).toBe('on');
    // A window in the background, a reduced motion or the translucent window change nothing here.
    expect(
      resolveAppearance(
        { ...defaults, material: 'translucent', reducedMotion: 'on' },
        { ...system, active: false },
      ).attributes.glass,
    ).toBe('on');
  });

  it('scales contrast by 1.12 per step and the root by the text size', () => {
    const up = resolveAppearance({ ...defaults, contrast: 2, textSize: 125 }, system);
    expect(up.properties['--contrast-k']).toBe('1.2544');
    expect(up.properties['--text-scale']).toBe('1.25');
    const down = resolveAppearance({ ...defaults, contrast: -2, textSize: 85 }, system);
    expect(down.properties['--contrast-k']).toBe('0.7972');
    expect(down.properties['--text-scale']).toBe('0.85');
  });

  it('sets the seed and its readable counterpart only for a custom accent', () => {
    const preset = resolveAppearance({ ...defaults, accent: 'violet' }, system);
    expect(preset.attributes.accent).toBe('violet');
    expect(preset.properties['--seed-accent']).toBeNull();
    const dark = resolveAppearance(
      { ...defaults, accent: 'custom', accentColor: '#1d3a8a' },
      system,
    );
    expect(dark.properties['--seed-accent']).toBe('#1d3a8a');
    expect(dark.properties['--on-accent']).toBe('#ffffff');
    const bright = resolveAppearance(
      { ...defaults, accent: 'custom', accentColor: '#ffe066' },
      system,
    );
    expect(bright.properties['--on-accent']).toBe('#000000');
  });

  it('uses a named family only when one is given', () => {
    expect(resolveAppearance({ ...defaults, font: 'custom' }, system).attributes.font).toBe(
      'default',
    );
    const named = resolveAppearance(
      { ...defaults, font: 'custom', fontFamily: ' Bahnschrift ' },
      system,
    );
    expect(named.attributes.font).toBe('custom');
    expect(named.properties['--font-ui']).toMatch(/^"Bahnschrift", /);
  });
});

describe('accent contrast', () => {
  it('every preset carries black, as tokens.css states', () => {
    const presets = ['#4c8dff', '#8f7cf7', '#3fcf8e', '#f2a52b', '#f26d4f', '#ee5d8f', '#2fc4bd'];
    for (const preset of presets) expect(onAccent(preset)).toBe('#000000');
  });

  it('computes WCAG ratios', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#141414', '#141414')).toBe(1);
  });
});
