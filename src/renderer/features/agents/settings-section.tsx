/** Settings: the Agents page (routines, memory, messages between agents, the chief of staff) and the Apps page (the connected apps). */
import { type FormEvent, useState } from 'react';
import type { AppTest, AppTransportDraft, ConnectedApp } from '../../../shared/agents';
import type { Language } from '../../../shared/i18n';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { Button } from '../../ui/Button';
import { confirm } from '../../ui/ConfirmDialog';
import { IconButton } from '../../ui/IconButton';
import { Input } from '../../ui/Input';
import { Segmented } from '../../ui/Segmented';
import { Textarea } from '../../ui/Textarea';
import { settingRow } from '../settings/controls';
import type { SettingsSection } from '../settings/section';
import { fail, messageOf } from './actions';
import { appsNow, useApps } from './apps';
import { type AgentsStrings, agentsStrings } from './strings';

/** `NAME=value` or `Name: value` lines as a record; lines without a name are left out. */
function pairs(text: string, separator: '=' | ':'): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const at = line.indexOf(separator);
    if (at <= 0) continue;
    const name = line.slice(0, at).trim();
    if (name !== '') out[name] = line.slice(at + 1).trim();
  }
  return out;
}

/** A command line split at spaces, keeping what is inside double quotes together. */
function words(line: string): string[] {
  return (line.match(/"[^"]*"|\S+/g) ?? []).map((word) => word.replace(/^"|"$/g, ''));
}

function summary(app: ConnectedApp): string {
  return app.transport.kind === 'http'
    ? app.transport.url
    : [app.transport.command, ...app.transport.args].join(' ');
}

function AppRow({ app }: { readonly app: ConnectedApp }) {
  const s = useStrings(agentsStrings);
  const [testing, setTesting] = useState(false);
  const test = (): void => {
    setTesting(true);
    host
      .call('agents.testApp', { id: app.id })
      .catch(fail)
      .finally(() => setTesting(false));
  };
  const remove = (): void => {
    void confirm({
      title: s.appRemoveTitle(app.name),
      body: s.appRemoveBody,
      confirmLabel: s.appRemove,
      danger: true,
    }).then((yes) => {
      if (yes) void host.call('agents.removeApp', { id: app.id }).catch(fail);
    });
  };
  const last = app.lastTest;
  return (
    <li className="ag-app" data-app={app.name}>
      <div className="ag-app-text">
        <span className="ag-app-name">{app.name}</span>
        <span className="ag-app-where">{summary(app)}</span>
        {last !== null && (
          <span className="ag-app-test" data-ok={last.ok ? '' : undefined}>
            {last.ok ? s.appOk(last.tools.length) : failedWords(last, s)}
          </span>
        )}
      </div>
      <Button size={28} variant="outline" loading={testing} onClick={test}>
        {s.appTest}
      </Button>
      <IconButton label={s.appRemove} icon="trash" size={28} onClick={remove} />
    </li>
  );
}

/** Why the last test failed, in the page's language; an unknown cause keeps the engine's words. */
function failedWords(test: AppTest, s: AgentsStrings): string {
  switch (test.reason) {
    case 'unreachable':
      return s.appUnreachable;
    case 'status':
      return s.appStatus(test.error ?? '');
    case 'timeout':
      return s.appTimeout;
    case 'notStarted':
      return s.appNotStarted;
    case 'stopped':
      return s.appStopped;
    default:
      return s.appFailed(test.error ?? '');
  }
}

function AddApp() {
  const s = useStrings(agentsStrings);
  const [kind, setKind] = useState<'http' | 'command'>('http');
  const [name, setName] = useState('');
  const [where, setWhere] = useState('');
  const [secrets, setSecrets] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const [missing, setMissing] = useState<'name' | 'where' | null>(null);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const given = name.trim();
    const target = where.trim();
    // What is missing is said for the field that lacks it, and that field is marked.
    if (given === '' || target === '') {
      setMissing(given === '' ? 'name' : 'where');
      setProblem(
        given === '' ? s.appNeedsName : kind === 'http' ? s.appNeedsUrl : s.appNeedsCommand,
      );
      return;
    }
    setMissing(null);
    let transport: AppTransportDraft;
    if (kind === 'http') {
      transport = { kind: 'http', url: target, headers: pairs(secrets, ':') };
    } else {
      const [command = '', ...args] = words(target);
      transport = { kind: 'command', command, args, cwd: null, env: pairs(secrets, '=') };
    }
    setBusy(true);
    setProblem(null);
    host
      .call('agents.addApp', { name: given, transport })
      .then(() => {
        setName('');
        setWhere('');
        setSecrets('');
      })
      .catch((error: unknown) => setProblem(messageOf(error)))
      .finally(() => setBusy(false));
  };

  // What is missing is said under the field that lacks it; anything else, above the button.
  const said = problem !== null && (
    <p className="ag-form-problem" role="alert">
      {problem}
    </p>
  );
  return (
    <form className="ag-app-add" onSubmit={submit}>
      <span className="ag-detail-label">{s.appAdd}</span>
      <Segmented
        label={s.appAdd}
        value={kind}
        onValueChange={setKind}
        options={[
          { value: 'http', label: s.appHttp },
          { value: 'command', label: s.appCommand },
        ]}
      />
      <Input
        size={28}
        value={name}
        maxLength={60}
        placeholder={s.appName}
        aria-label={s.appName}
        invalid={missing === 'name'}
        onChange={(event) => setName(event.currentTarget.value)}
      />
      {missing === 'name' && said}
      <Input
        size={28}
        value={where}
        placeholder={kind === 'http' ? s.appUrl : s.appCommandLine}
        aria-label={kind === 'http' ? s.appUrl : s.appCommandLine}
        spellCheck={false}
        invalid={missing === 'where'}
        onChange={(event) => setWhere(event.currentTarget.value)}
      />
      {missing === 'where' && said}
      <Textarea
        rows={2}
        maxHeight="8rem"
        value={secrets}
        placeholder={kind === 'http' ? s.appSecretsHttp : s.appSecrets}
        aria-label={kind === 'http' ? s.appSecretsHttp : s.appSecrets}
        spellCheck={false}
        onChange={(event) => setSecrets(event.currentTarget.value)}
      />
      {missing === null && said}
      <div className="ag-form-actions">
        <span className="ag-form-gap" />
        <Button type="submit" size={28} variant="primary" loading={busy}>
          {s.appSave}
        </Button>
      </div>
    </form>
  );
}

/** The Apps page: what is connected, each one tested and removed here, and the form that adds one. */
function AppsBlock() {
  const s = useStrings(agentsStrings);
  const apps = useApps();
  return (
    <div className="ag-apps">
      <div className="ui-settings-card">
        {apps.phase === 'error' && (
          <p className="ag-apps-note" role="alert">
            {apps.error}
          </p>
        )}
        {apps.phase === 'ready' && apps.apps.length === 0 && (
          <p className="ag-apps-note">{s.appNone}</p>
        )}
        {apps.apps.length > 0 && (
          <ul className="ag-apps-list">
            {apps.apps.map((app) => (
              <AppRow key={app.id} app={app} />
            ))}
          </ul>
        )}
      </div>
      <div className="ui-settings-card">
        <AddApp />
      </div>
    </div>
  );
}

const wordsOf =
  (
    key: {
      [K in keyof (typeof agentsStrings)['en']]: (typeof agentsStrings)['en'][K] extends string
        ? K
        : never;
    }[keyof (typeof agentsStrings)['en']],
  ) =>
  (language: Language): string =>
    agentsStrings[language][key];

const minutes = wordsOf('settingsMinutes');

/** Settings › Agents, a card per thing: routines, memory, messages between agents, the chief of staff. */
export const agentsSection: SettingsSection = {
  id: 'agents',
  label: wordsOf('settingsRoutines'),
  rows: [
    settingRow({
      id: 'catch-up-missed',
      setting: 'agents.catchUpMissed',
      label: wordsOf('settingsCatchUp'),
      tooltip: wordsOf('settingsCatchUpTip'),
      control: { kind: 'toggle' },
    }),
  ],
};

export const agentsMemorySection: SettingsSection = {
  id: 'agents-memory',
  page: 'agents',
  label: wordsOf('settingsMemory'),
  rows: [
    settingRow({
      id: 'memory-budget',
      setting: 'agents.memoryBudget',
      label: wordsOf('settingsBudget'),
      tooltip: wordsOf('settingsBudgetTip'),
      control: {
        kind: 'stepper',
        min: 0,
        max: 20_000,
        step: 500,
        unit: wordsOf('settingsBudgetUnit'),
      },
    }),
  ],
};

export const agentsMessagesSection: SettingsSection = {
  id: 'agents-messages',
  page: 'agents',
  label: wordsOf('settingsMessages'),
  rows: [
    settingRow({
      id: 'message-depth',
      setting: 'agents.messageDepth',
      label: wordsOf('settingsDepth'),
      tooltip: wordsOf('settingsDepthTip'),
      control: { kind: 'stepper', min: 1, max: 8, unit: wordsOf('settingsDepthUnit') },
    }),
    settingRow({
      id: 'messages-per-hour',
      setting: 'agents.messagesPerHour',
      label: wordsOf('settingsPerHour'),
      tooltip: wordsOf('settingsPerHourTip'),
      control: { kind: 'stepper', min: 1, max: 500, unit: wordsOf('settingsPerHourUnit') },
    }),
    settingRow({
      id: 'reply-minutes',
      setting: 'agents.replyMinutes',
      label: wordsOf('settingsReply'),
      tooltip: wordsOf('settingsReplyTip'),
      control: { kind: 'stepper', min: 1, max: 240, unit: minutes },
    }),
  ],
};

export const agentsChiefSection: SettingsSection = {
  id: 'agents-chief',
  page: 'agents',
  label: wordsOf('settingsChief'),
  rows: [
    settingRow({
      id: 'tasks-per-agent',
      setting: 'agents.delegationsPerAgent',
      label: wordsOf('settingsTasksAtOnce'),
      tooltip: wordsOf('settingsTasksTip'),
      control: { kind: 'stepper', min: 1, max: 10, unit: wordsOf('settingsTasksUnit') },
    }),
    settingRow({
      id: 'check-ins',
      setting: 'agents.checkIns',
      label: wordsOf('settingsCheckIns'),
      tooltip: wordsOf('settingsCheckInsTip'),
      control: { kind: 'toggle' },
    }),
    settingRow({
      id: 'check-in-minutes',
      setting: 'agents.checkInMinutes',
      label: wordsOf('settingsCheckInMinutes'),
      tooltip: wordsOf('settingsCheckInTip'),
      control: { kind: 'stepper', min: 5, max: 1440, step: 5, unit: minutes },
      // Without check-ins the interval does not apply.
      visible: (context) => context.get('agents.checkIns'),
    }),
  ],
};

export const appsSection: SettingsSection = {
  id: 'apps',
  label: (language) => agentsStrings[language].settingsApps,
  rows: [],
  Component: AppsBlock,
  entries: () =>
    appsNow().map((app) => ({
      key: `apps/${app.id}`,
      kind: 'live',
      page: 'apps',
      row: null,
      title: () => app.name,
      terms: [summary(app)],
    })),
};
