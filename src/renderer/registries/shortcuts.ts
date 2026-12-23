import { agentsShortcuts } from '../features/agents/shortcuts';
import { codeShortcuts } from '../features/code/shortcuts';
import { deskGridShortcuts } from '../features/desk/grid/shortcuts';
import { deskShortcuts } from '../features/desk/shortcuts';
import { dockShortcuts } from '../features/dock/shortcuts';
import { settingsShortcuts } from '../features/settings/shortcuts';
import { shellShortcuts } from '../features/shell/shortcuts';
import { shipShortcuts } from '../features/ship/shortcuts';
import { voiceShortcuts } from '../features/voice/shortcuts';
import type { ShortcutDefinition } from '../lib/shortcuts';

/**
 * Every keyboard shortcut, by id. APPEND-ONLY: add one line for your feature's
 * shortcuts, keep the others as they are. Ids are `feature.action`.
 */
export const shortcuts = {
  ...shellShortcuts,
  ...settingsShortcuts,
  ...voiceShortcuts,
  ...agentsShortcuts,
  ...codeShortcuts,
  // Before the side panel's: the two share a few chords, and the grid's answer while the keys are in it.
  ...deskGridShortcuts,
  ...deskShortcuts,
  ...dockShortcuts,
  ...shipShortcuts,
} satisfies Record<string, ShortcutDefinition>;

export type ShortcutId = keyof typeof shortcuts;
