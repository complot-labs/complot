import { SEARCH_ENGINES, searchEngine } from '../../../shared/dock';
import { choiceRow, settingRow } from '../settings/controls';
import type { SettingsSection } from '../settings/section';
import { dockStrings } from './strings';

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
    }),
    settingRow({
      id: 'wrap-lines',
      setting: 'dock.wrapLines',
      label: (language) => dockStrings[language].wrapLines,
      control: { kind: 'toggle' },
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
