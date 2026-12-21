import { SEARCH_ENGINES, searchEngine } from '../../../shared/dock';
import type { RowContext } from '../../../shared/settings-schema';
import { previewStrings } from '../code/preview/strings';
import { choiceRow, settingRow } from '../settings/controls';
import type { SettingsSection } from '../settings/section';
import { dockStrings } from './strings';

/** The Code page is about projects: without one it does not exist, and these rows do not bring it. */
const withProjects = (context: RowContext): boolean => context.has('projects');

/** Settings → Code: how the side panel's file viewer behaves. */
export const dockSection: SettingsSection = {
  id: 'dock',
  page: 'code',
  label: (language) => dockStrings[language].settingsLabel,
  rows: [
    settingRow({
      id: 'follow-agent',
      setting: 'dock.followAgent',
      label: (language) => dockStrings[language].followAgent,
      tooltip: (language) => dockStrings[language].followAgentHint,
      control: { kind: 'toggle' },
      visible: withProjects,
    }),
    settingRow({
      id: 'auto-preview',
      setting: 'dock.autoPreview',
      label: (language) => previewStrings[language].autoPreview,
      tooltip: (language) => previewStrings[language].autoPreviewHint,
      control: { kind: 'toggle' },
      visible: withProjects,
    }),
    settingRow({
      id: 'wrap-lines',
      setting: 'dock.wrapLines',
      label: (language) => dockStrings[language].wrapLines,
      control: { kind: 'toggle' },
      visible: withProjects,
    }),
  ],
};

/** Settings → Browser: where the address bar sends plain words. */
export const dockBrowserSection: SettingsSection = {
  id: 'dock-address',
  page: 'browser',
  label: (language) => dockStrings[language].addressBar,
  rows: [
    choiceRow({
      id: 'search-engine',
      setting: 'dock.searchEngine',
      choices: SEARCH_ENGINES.map((engine) => engine.id),
      label: (language) => dockStrings[language].searchEngine,
      // An engine's own name is never translated.
      choiceLabel: (choice) => searchEngine(choice).name,
    }),
  ],
};
