/**
 * Settings › About: the welcome screen again, and the app's updates: their
 * state and controls when the build has an update feed, and plainly that they
 * are not set up when it has none.
 */
import { host } from '../../lib/host';
import { useLanguage, useStrings } from '../../lib/i18n';
import { Button } from '../../ui';
import { openWelcome } from '../onboarding/store';
import { clockText } from '../settings/data/usage-model';
import { closeSettings } from '../settings/dialog-store';
import type { SettingsSection } from '../settings/section';
import { useUpdateState } from './store';
import { updateStrings } from './strings';

function UpdateControl() {
  const s = useStrings(updateStrings);
  const language = useLanguage();
  const state = useUpdateState();
  const check = () => void host.call('updates.check').catch(() => undefined);
  const restart = () => void host.call('updates.install').catch(() => undefined);
  let line: string;
  switch (state.kind) {
    case 'none':
      // No feed in this build: said plainly, with nothing to press.
      return (
        <span className="settings-value" title={s.notSetUpTip}>
          {s.notSetUp}
        </span>
      );
    case 'idle':
      line =
        state.checkedAt === null
          ? s.notChecked
          : s.checkedAt(clockText(state.checkedAt, Date.now(), language));
      break;
    case 'checking':
      line = s.checking;
      break;
    case 'downloading':
      line =
        state.percent === null
          ? s.downloading(state.version)
          : s.downloadingPercent(state.version, state.percent);
      break;
    case 'ready':
      line = s.ready(state.version);
      break;
    case 'error':
      line = s.failed;
      break;
  }
  return (
    <span className="flex items-center gap-8">
      <span
        className="settings-value"
        data-numeric=""
        title={state.kind === 'error' ? state.message : undefined}
      >
        {line}
      </span>
      {/* While it checks or downloads there is nothing to press: the line says what it does. */}
      {state.kind === 'ready' ? (
        <Button size={28} variant="primary" onClick={restart} title={s.restartTip}>
          {s.restart}
        </Button>
      ) : state.kind === 'idle' || state.kind === 'error' ? (
        <Button size={28} variant="outline" onClick={check}>
          {state.kind === 'error' ? s.retry : s.check}
        </Button>
      ) : null}
    </span>
  );
}

function WelcomeControl() {
  const s = useStrings(updateStrings);
  return (
    <Button
      size={28}
      variant="outline"
      onClick={() => {
        closeSettings();
        openWelcome();
      }}
    >
      {s.welcomeShow}
    </Button>
  );
}

export const aboutServicesSection: SettingsSection = {
  id: 'app-services',
  page: 'about',
  label: (l) => updateStrings[l].section,
  rows: [
    {
      id: 'updates',
      label: (l) => updateStrings[l].updates,
      keywords: (l) => [updateStrings[l].restart, updateStrings[l].check],
      control: { kind: 'custom', Component: UpdateControl },
    },
    {
      id: 'welcome',
      label: (l) => updateStrings[l].welcome,
      tooltip: (l) => updateStrings[l].welcomeTip,
      keywords: (l) => [updateStrings[l].welcomeShow],
      control: { kind: 'custom', Component: WelcomeControl },
    },
  ],
};
