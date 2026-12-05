import { appearanceSettings } from './appearance';
import { generalSettings } from './general';
import { gitSettings } from './git';
import { hostingSettings } from './hosting';
import type { SettingSpec } from './setting';
import { workspaceSettings } from './workspace';

/**
 * Every domain that declares settings. APPEND-ONLY: add one line for your
 * domain, keep the others as they are. Keys are exposed as `domain.key`.
 */
export const settingsRegistry = {
  general: generalSettings,
  appearance: appearanceSettings,
  workspace: workspaceSettings,
  git: gitSettings,
  hosting: hostingSettings,
} as const satisfies Record<string, Record<string, SettingSpec<unknown>>>;
