import type { Language } from '../../../shared/i18n';
import type { SettingsSnapshot } from '../../../shared/settings';
import { pageOf, type SearchIndex, search } from '../../../shared/settings-schema';
import { getSettings } from '../../lib/settings';
import type { IconName } from '../../ui/Icon';
import type { PaletteCommand } from '../../ui/palette-store';
import { openSettings } from './dialog-store';
import { facts, liveVersion } from './runtime';
import { buildSettingsIndex } from './search-now';
import { settingsStrings } from './strings';

/** How many settings the palette lists for what was typed: they come last, and stay few. */
const MOST = 3;

let cached: {
  readonly settings: SettingsSnapshot;
  readonly facts: Readonly<Record<string, boolean>>;
  readonly live: number;
  readonly index: SearchIndex;
} | null = null;

function indexNow(): SearchIndex {
  const settings = getSettings();
  const factValues = facts.get();
  const live = liveVersion.get();
  if (
    cached === null ||
    cached.settings !== settings ||
    cached.facts !== factValues ||
    cached.live !== live
  ) {
    cached = { settings, facts: factValues, live, index: buildSettingsIndex(settings, factValues) };
  }
  return cached.index;
}

/** The settings the palette shows for what was typed: each one opens its page on its row. */
export function findSettings(query: string, language: Language): PaletteCommand[] {
  return search(indexNow(), query, language)
    .slice(0, MOST)
    .map((hit) => {
      const page = pageOf(hit.entry.page);
      const { row, keys } = hit.entry;
      return {
        id: `settings:${hit.entry.key}`,
        // A row is named with its page, so the same word on two pages tells them apart.
        title: row === null ? hit.title : `${page.label(language)} · ${hit.title}`,
        group: (in_: Language) => settingsStrings[in_].paletteGroup,
        icon: page.icon as IconName,
        ...(keys === undefined || keys === '' ? {} : { keys }),
        run: () =>
          row === null ? openSettings(hit.entry.page) : openSettings(hit.entry.page, row),
      };
    });
}
