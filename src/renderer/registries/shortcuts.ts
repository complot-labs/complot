import { codeShortcuts } from '../features/code/shortcuts';
import { settingsShortcuts } from '../features/settings/shortcuts';
import { shellShortcuts } from '../features/shell/shortcuts';
import type { ShortcutDefinition } from '../lib/shortcuts';

/**
 * Every keyboard shortcut, by id. APPEND-ONLY: add one line for your feature's
 * shortcuts, keep the others as they are. Ids are `feature.action`.
 */
export const shortcuts = {
  ...shellShortcuts,
  ...settingsShortcuts,
  ...codeShortcuts,
} satisfies Record<string, ShortcutDefinition>;

export type ShortcutId = keyof typeof shortcuts;
