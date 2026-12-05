import { WATCH_MODES, type WatchMode } from '../../../shared/ship';
import { useStrings } from '../../lib/i18n';
import { setSetting, useSetting } from '../../lib/settings';
import { Button } from '../../ui';
import { choiceRow, customRow, settingRow } from '../settings/controls';
import type { SettingsSection } from '../settings/section';
import { shipStrings } from './strings';

/** The answers given to "commit on the default branch?": how many, and a way to be asked again. */
function Remembered({ labelId }: { readonly labelId: string }) {
  const s = useStrings(shipStrings);
  const count = Object.keys(useSetting('ship.defaultBranch')).length;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a label and its one action, named by the row
    <span className="ship-remembered" role="group" aria-labelledby={labelId}>
      {s.rememberedCount(count)}
      <Button variant="outline" size={28} onClick={() => void setSetting('ship.defaultBranch', {})}>
        {s.forget}
      </Button>
    </span>
  );
}

/** Shipping, on the Git page of Settings: what a thread does once its pull request is open. */
export const shipSection: SettingsSection = {
  id: 'ship',
  page: 'git',
  label: (language) => shipStrings[language].settingsCard,
  rows: [
    {
      ...choiceRow({
        id: 'ship-watch',
        setting: 'ship.watch',
        choices: WATCH_MODES,
        label: (language) => shipStrings[language].settingWatch,
        choiceLabel: (choice: WatchMode, language) =>
          choice === 'wake'
            ? shipStrings[language].watchWake
            : choice === 'off'
              ? shipStrings[language].watchOff
              : shipStrings[language].watchNotify,
      }),
      tooltip: (language) => shipStrings[language].settingWatchTip,
    },
    settingRow({
      id: 'ship-max-wakes',
      setting: 'ship.maxWakes',
      label: (language) => shipStrings[language].settingMaxWakes,
      tooltip: (language) => shipStrings[language].settingMaxWakesTip,
      control: { kind: 'stepper', min: 1, max: 20 },
    }),
    settingRow({
      id: 'ship-archive-on-merge',
      setting: 'ship.archiveOnMerge',
      label: (language) => shipStrings[language].settingArchive,
      control: { kind: 'toggle' },
    }),
    settingRow({
      id: 'ship-pull-request-tools',
      setting: 'ship.pullRequestTools',
      label: (language) => shipStrings[language].settingTools,
      tooltip: (language) => shipStrings[language].settingToolsTip,
      control: { kind: 'toggle' },
    }),
    customRow({
      id: 'ship-default-branch',
      setting: 'ship.defaultBranch',
      label: (language) => shipStrings[language].settingDefaultBranch,
      Component: Remembered,
      // Nothing remembered, nothing to forget: the row does not exist.
      visible: (context) => Object.keys(context.get('ship.defaultBranch')).length > 0,
    }),
  ],
};
