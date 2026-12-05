import { appearanceSection } from '../features/appearance/settings-section';
import { generalSection } from '../features/general/settings-section';
import type { SettingsSection } from '../features/settings/section';

/**
 * Pages of the settings dialog, in nav order. APPEND-ONLY: add one line for
 * your feature's section, keep the others as they are.
 */
export const settingsSections = {
  general: generalSection,
  appearance: appearanceSection,
} satisfies Record<string, SettingsSection>;
