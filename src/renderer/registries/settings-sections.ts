import { appearanceSection } from '../features/appearance/settings-section';
import { composerSection } from '../features/composer/settings-section';
import { dockBrowserSection, dockSection } from '../features/dock/settings-section';
import { generalSection } from '../features/general/settings-section';
import type { SettingsSection } from '../features/settings/section';
import {
  voiceEngineSection,
  voiceMicrophoneSection,
  voiceModelsSection,
  voiceSection,
} from '../features/voice/settings-section';

/**
 * Pages of the settings dialog, in nav order. APPEND-ONLY: add one line for
 * your feature's section, keep the others as they are.
 */
export const settingsSections = {
  general: generalSection,
  appearance: appearanceSection,
  composer: composerSection,
  voice: voiceSection,
  voiceMicrophone: voiceMicrophoneSection,
  voiceModels: voiceModelsSection,
  voiceEngine: voiceEngineSection,
  dock: dockSection,
  dockBrowser: dockBrowserSection,
} satisfies Record<string, SettingsSection>;
