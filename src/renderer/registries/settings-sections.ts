import { appearanceSection } from '../features/appearance/settings-section';
import { composerSection } from '../features/composer/settings-section';
import { generalSection } from '../features/general/settings-section';
import type { SettingsSection } from '../features/settings/section';
import { voiceSection } from '../features/voice/settings-section';

/**
 * Pages of the settings dialog, in nav order. APPEND-ONLY: add one line for
 * your feature's section, keep the others as they are.
 */
export const settingsSections = {
  general: generalSection,
  appearance: appearanceSection,
  composer: composerSection,
  voice: voiceSection,
} satisfies Record<string, SettingsSection>;
