import {
  agentsChiefSection,
  agentsMemorySection,
  agentsMessagesSection,
  agentsNoticesSection,
  agentsRoutinesSection,
  agentsSection,
  appsSection,
} from '../features/agents/settings-section';
import { appearanceSection } from '../features/appearance/settings-section';
import { composerSection } from '../features/composer/settings-section';
import { terminalSection } from '../features/desk/settings-section';
import { dockBrowserSection, dockSection } from '../features/dock/settings-section';
import { generalSection } from '../features/general/settings-section';
import { notifySection, notifySoundsSection } from '../features/notify/settings-section';
import { phoneSection } from '../features/phone/settings-section';
import type { SettingsSection } from '../features/settings/section';
import { shipSection } from '../features/ship/settings-section';
import { toolUpdatesSection } from '../features/toolUpdates/settings-section';
import { aboutServicesSection } from '../features/updates/settings-section';
import { usageSection } from '../features/usage/settings-section';
import {
  voiceEngineSection,
  voiceMicrophoneSection,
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
  voiceEngine: voiceEngineSection,
  agents: agentsSection,
  apps: appsSection,
  notifications: notifySection,
  notificationSounds: notifySoundsSection,
  usage: usageSection,
  aboutServices: aboutServicesSection,
  dock: dockSection,
  dockBrowser: dockBrowserSection,
  ship: shipSection,
  agentsMemory: agentsMemorySection,
  agentsMessages: agentsMessagesSection,
  agentsChief: agentsChiefSection,
  toolUpdates: toolUpdatesSection,
  agentsRoutines: agentsRoutinesSection,
  agentsNotices: agentsNoticesSection,
  phone: phoneSection,
  terminal: terminalSection,
} satisfies Record<string, SettingsSection>;
