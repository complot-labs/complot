/**
 * Settings › Accounts, after the tools: whether the app searches for new versions of them, and
 * when it last did. Off, nothing is contacted and the cards say nothing about updates. The search
 * is asked for by the page's one check, in its title line: this row only says when.
 */
import { useLanguage, useStrings } from '../../lib/i18n';
import { Tooltip } from '../../ui';
import { settingRow } from '../settings/controls';
import { clockText } from '../settings/data/usage-model';
import type { SettingsSection } from '../settings/section';
import { useToolUpdates } from './store';
import { toolUpdatesStrings } from './strings';

function LastCheck() {
  const s = useStrings(toolUpdatesStrings);
  const language = useLanguage();
  const state = useToolUpdates();
  const failed = state.tools.filter((tool) => tool.error !== null);
  const line = state.checking
    ? s.checking
    : state.checkedAt === null
      ? s.notChecked
      : clockText(state.checkedAt, Date.now(), language);
  return (
    <span className="settings-inline">
      {failed.length > 0 && !state.checking ? (
        <Tooltip label={failed.map((tool) => tool.error).join(' · ')} side="top">
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: focus shows why, as hover does */}
          <span className="settings-value text-bad" tabIndex={0}>
            {s.readFailed}
          </span>
        </Tooltip>
      ) : (
        <span className="settings-value" data-numeric="">
          {line}
        </span>
      )}
    </span>
  );
}

export const toolUpdatesSection: SettingsSection = {
  id: 'tool-updates',
  page: 'accounts',
  label: (l) => toolUpdatesStrings[l].section,
  rows: [
    settingRow({
      id: 'check-tools',
      setting: 'toolUpdates.check',
      label: (l) => toolUpdatesStrings[l].check,
      tooltip: (l) => toolUpdatesStrings[l].checkTip,
      keywords: (l) => [toolUpdatesStrings[l].update, toolUpdatesStrings[l].section],
      control: { kind: 'toggle' },
    }),
    {
      id: 'last-check',
      label: (l) => toolUpdatesStrings[l].lastCheck,
      control: { kind: 'custom', Component: LastCheck },
      visible: (context) => context.get('toolUpdates.check'),
    },
  ],
};
