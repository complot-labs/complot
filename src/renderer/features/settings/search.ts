import type { Language } from '../../../shared/i18n';
import type { SettingsRow, SettingsSection } from './section';

/** Lowercase and without diacritics, so "apariencia" matches "Apariencia" and "acrilico" "Acrílico". */
export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim();
}

export interface SectionMatch {
  readonly section: SettingsSection;
  readonly rows: readonly SettingsRow[];
}

/**
 * Sections and rows matching a query in the given language. A section whose
 * own label matches contributes all its rows.
 */
export function searchSettings(
  sections: readonly SettingsSection[],
  query: string,
  language: Language,
): SectionMatch[] {
  const needle = normalize(query);
  if (needle === '') return sections.map((section) => ({ section, rows: section.rows }));
  const hit = (text: string): boolean => normalize(text).includes(needle);
  return sections.flatMap((section) => {
    if (hit(section.label(language))) return [{ section, rows: section.rows }];
    const rows = section.rows.filter(
      (row) => hit(row.label(language)) || (row.keywords?.(language) ?? []).some(hit),
    );
    return rows.length > 0 ? [{ section, rows }] : [];
  });
}
