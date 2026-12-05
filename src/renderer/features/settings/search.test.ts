import { describe, expect, it } from 'vitest';
import { normalize, searchSettings } from './search';
import type { SettingsSection } from './section';

const control = { kind: 'custom', Component: () => null } as const;
const sections: SettingsSection[] = [
  {
    id: 'appearance',
    label: (l) => (l === 'es' ? 'Apariencia' : 'Appearance'),
    rows: [
      {
        id: 'theme',
        label: (l) => (l === 'es' ? 'Tema' : 'Theme'),
        keywords: () => ['Oscuro'],
        control,
      },
      {
        id: 'material',
        label: (l) => (l === 'es' ? 'Material de la ventana' : 'Window material'),
        control,
      },
    ],
  },
  {
    id: 'general',
    label: () => 'General',
    rows: [{ id: 'language', label: () => 'Idioma', control }],
  },
];

describe('settings search', () => {
  it('ignores case and accents', () => {
    expect(normalize('Acrílico')).toBe('acrilico');
  });

  it('returns every section for an empty query', () => {
    expect(searchSettings(sections, '  ', 'en').map((m) => m.section.id)).toEqual([
      'appearance',
      'general',
    ]);
  });

  it('finds rows by label and keywords in the current language', () => {
    expect(searchSettings(sections, 'oscuro', 'es')[0]?.rows.map((r) => r.id)).toEqual(['theme']);
    expect(searchSettings(sections, 'ventana', 'es')[0]?.rows.map((r) => r.id)).toEqual([
      'material',
    ]);
    expect(searchSettings(sections, 'window', 'es')).toEqual([]);
  });

  it('keeps every row of a section whose name matches', () => {
    expect(searchSettings(sections, 'apariencia', 'es')[0]?.rows).toHaveLength(2);
  });
});
