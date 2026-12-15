/**
 * Settings › About: the welcome screen again, and the app's updates: their
 * state and controls when the build has an update feed; with none the row
 * does not exist and the page shows the version alone.
 */
import { host } from '../../lib/host';
import { useLanguage, useStrings } from '../../lib/i18n';
import { Button, Tooltip } from '../../ui';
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
      // No feed in this build: the row is not shown (`visible` below).
      return null;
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
    case 'restarting':
      line = s.restarting;
      break;
    case 'error':
      return <FailedUpdate message={state.message} installer={state.installer} onRetry={check} />;
  }
  return (
    <span className="flex items-center gap-8">
      <span className="settings-value" data-numeric="">
        {line}
      </span>
      {/* While it checks or downloads there is nothing to press: the line says what it does. */}
      {state.kind === 'ready' ? (
        <Button size={28} variant="primary" onClick={restart} title={s.restartTip}>
          {s.restart}
        </Button>
      ) : state.kind === 'idle' ? (
        <Button size={28} variant="outline" onClick={check}>
          {s.check}
        </Button>
      ) : null}
    </span>
  );
}

/**
 * An update that failed says so, gives the updater's reason on hover when it gave one, and
 * offers what can be done next whatever the reason: try again, and, once the release was read,
 * get its installer by hand from where it is (the address is the button's tooltip).
 */
function FailedUpdate({
  message,
  installer,
  onRetry,
}: {
  readonly message: string;
  readonly installer: string | null;
  readonly onRetry: () => void;
}) {
  const s = useStrings(updateStrings);
  const line = (
    <span className="settings-value text-bad" tabIndex={message === '' ? undefined : 0}>
      {s.failed}
    </span>
  );
  return (
    <span className="flex items-center gap-8">
      {message === '' ? (
        line
      ) : (
        <Tooltip label={message} side="top">
          {line}
        </Tooltip>
      )}
      {installer !== null && (
        <Tooltip label={installer} side="top">
          <Button
            size={28}
            variant="outline"
            icon="external-link"
            onClick={() => window.open(installer, '_blank', 'noopener')}
          >
            {s.installer}
          </Button>
        </Tooltip>
      )}
      <Button size={28} variant="outline" onClick={onRetry}>
        {s.retry}
      </Button>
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
      visible: (context) => context.has('updates'),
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
