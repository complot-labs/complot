import { appearanceSettings } from './appearance';
import { browserSettings } from './browser';
import { composerSettings } from './composer';
import { generalSettings } from './general';
import { gitSettings } from './git';
import { hostingSettings } from './hosting';
import { sessionsSettings } from './sessions';
import type { SettingSpec } from './setting';
import { shortcutsSettings } from './shortcuts';
import { workspaceSettings } from './workspace';

/**
 * Every domain that declares settings. APPEND-ONLY: add one line for your
 * domain, keep the others as they are. Keys are exposed as `domain.key`.
 */
export const settingsRegistry = {
  general: generalSettings,
  appearance: appearanceSettings,
  workspace: workspaceSettings,
  sessions: sessionsSettings,
  git: gitSettings,
  hosting: hostingSettings,
  browser: browserSettings,
  composer: composerSettings,
  shortcuts: shortcutsSettings,
} as const satisfies Record<string, Record<string, SettingSpec<unknown>>>;
