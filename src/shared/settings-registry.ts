import { agentsSettings } from './agents';
import { appearanceSettings } from './appearance';
import { browserSettings } from './browser';
import { codeSettings } from './code';
import { composerSettings } from './composer';
import { dockSettings } from './dock';
import { filesSettings } from './files';
import { generalSettings } from './general';
import { gitSettings } from './git';
import { goalsSettings } from './goals';
import { hostingSettings } from './hosting';
import { limitsSettings } from './limits';
import { notifySettings } from './notify';
import { onboardingSettings } from './onboarding';
import { paletteSettings } from './palette';
import { presenceSettings } from './presence';
import { sessionsSettings } from './sessions';
import type { SettingSpec } from './setting';
import { shipSettings } from './ship';
import { shortcutsSettings } from './shortcuts';
import { terminalSettings } from './terminal';
import { toolUpdatesSettings } from './toolUpdates';
import { voiceSettings } from './voice';
import { workSettings } from './work';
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
  terminal: terminalSettings,
  files: filesSettings,
  agents: agentsSettings,
  voice: voiceSettings,
  shortcuts: shortcutsSettings,
  notify: notifySettings,
  limits: limitsSettings,
  onboarding: onboardingSettings,
  palette: paletteSettings,
  code: codeSettings,
  dock: dockSettings,
  ship: shipSettings,
  toolUpdates: toolUpdatesSettings,
  presence: presenceSettings,
  work: workSettings,
  goals: goalsSettings,
} as const satisfies Record<string, Record<string, SettingSpec<unknown>>>;
