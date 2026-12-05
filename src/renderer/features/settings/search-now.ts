import type { SettingsSnapshot } from '../../../shared/settings';
import { buildIndex, type SearchIndex } from '../../../shared/settings-schema';
import { modelEntries, rowContext } from './model';
import { settingsModel } from './registry';
import { liveEntries } from './runtime';

/**
 * The search index of Settings as it stands: every page and row that exists
 * right now, what features registered, and the live entries. The dialog and
 * the command palette both ask here, so they find the same things.
 */
export function buildSettingsIndex(
  settings: SettingsSnapshot,
  facts: Readonly<Record<string, boolean>>,
): SearchIndex {
  return buildIndex([
    ...modelEntries(settingsModel, rowContext(settings, facts)),
    ...settingsModel.sectionEntries.flatMap((entries) => [...entries()]),
    ...liveEntries(),
  ]);
}
