/**
 * Settings › Accounts, after the tools: whether the app searches for new versions of them, and
 * when it last did. Off, nothing is contacted and the cards say nothing about updates. Each row
 * has one name: the second says the time and offers the search as an icon, not a word again.
 */
import { host } from '../../lib/host';
import { useLanguage, useStrings } from '../../lib/i18n';
import { IconButton, Tooltip } from '../../ui';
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
      <IconButton
        label={s.checkNow}
        icon="refresh"
        size={24}
        tooltipSide="top"
        data-busy={state.checking ? '' : undefined}
        className="settings-refresh"
        onClick={() => void host.call('toolUpdates.check').catch(() => undefined)}
      />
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
