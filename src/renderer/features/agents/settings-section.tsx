/** The Agents page of the settings dialog: how routines and messages behave, and the connected apps. */
import { type FormEvent, type ReactNode, useState } from 'react';
import type { AppTransportDraft, ConnectedApp } from '../../../shared/agents';
import type { SettingKey } from '../../../shared/settings';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { setSetting, useSetting } from '../../lib/settings';
import { Button } from '../../ui/Button';
import { confirm } from '../../ui/ConfirmDialog';
import { Dialog } from '../../ui/Dialog';
import { Input } from '../../ui/Input';
import { Segmented } from '../../ui/Segmented';
import { Stepper } from '../../ui/Stepper';
import { Switch } from '../../ui/Switch';
import { Textarea } from '../../ui/Textarea';
import type { SettingsRow, SettingsSection } from '../settings/section';
import { fail, messageOf } from './actions';
import { useApps } from './apps';
import { type AgentsStrings, agentsStrings } from './strings';

type NumberKey = Extract<
  SettingKey,
  'agents.messageDepth' | 'agents.messagesPerHour' | 'agents.replyMinutes' | 'agents.memoryBudget'
>;

interface Range {
  readonly setting: NumberKey;
  readonly min: number;
  readonly max: number;
  readonly step?: number;
}

function NumberSetting({
  labelId,
  setting,
  min,
  max,
  step = 1,
}: Range & { readonly labelId: string }) {
  const value = useSetting(setting);
  return (
    <Stepper
      labelledBy={labelId}
      value={value}
      min={min}
      max={max}
      step={step}
      onValueChange={(next) => void setSetting(setting, next)}
    />
  );
}

type RowControl = (props: { readonly labelId: string }) => ReactNode;

const Depth: RowControl = ({ labelId }) => (
  <NumberSetting labelId={labelId} setting="agents.messageDepth" min={1} max={8} />
);
const PerHour: RowControl = ({ labelId }) => (
  <NumberSetting labelId={labelId} setting="agents.messagesPerHour" min={1} max={500} />
);
const Reply: RowControl = ({ labelId }) => (
  <NumberSetting labelId={labelId} setting="agents.replyMinutes" min={1} max={240} />
);
const Budget: RowControl = ({ labelId }) => (
  <NumberSetting labelId={labelId} setting="agents.memoryBudget" min={0} max={20_000} step={500} />
);

function numberRow(id: string, label: keyof AgentsStrings, Component: RowControl): SettingsRow {
  return {
    id,
    label: (language) => agentsStrings[language][label] as string,
    control: { kind: 'custom', Component },
  };
}

function CatchUp({ labelId }: { readonly labelId: string }) {
  const value = useSetting('agents.catchUpMissed');
  return (
    <Switch
      labelledBy={labelId}
      checked={value}
      onCheckedChange={(next) => void setSetting('agents.catchUpMissed', next)}
    />
  );
}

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
            {last.ok ? s.appOk(last.tools.length) : s.appFailed(last.error ?? '')}
          </span>
        )}
      </div>
      <Button size={24} loading={testing} onClick={test}>
        {s.appTest}
      </Button>
      <Button size={24} variant="danger" onClick={remove}>
        {s.appRemove}
      </Button>
    </li>
  );
}

function AddApp() {
  const s = useStrings(agentsStrings);
  const [kind, setKind] = useState<'http' | 'command'>('http');
  const [name, setName] = useState('');
  const [where, setWhere] = useState('');
  const [secrets, setSecrets] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const given = name.trim();
    const target = where.trim();
    if (given === '' || target === '') {
      setProblem(s.appInvalid);
      return;
    }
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
        onChange={(event) => setName(event.currentTarget.value)}
      />
      <Input
        size={28}
        value={where}
        placeholder={kind === 'http' ? s.appUrl : s.appCommandLine}
        aria-label={kind === 'http' ? s.appUrl : s.appCommandLine}
        spellCheck={false}
        onChange={(event) => setWhere(event.currentTarget.value)}
      />
      <Textarea
        rows={2}
        maxHeight="8rem"
        value={secrets}
        placeholder={kind === 'http' ? s.appSecretsHttp : s.appSecrets}
        aria-label={kind === 'http' ? s.appSecretsHttp : s.appSecrets}
        spellCheck={false}
        onChange={(event) => setSecrets(event.currentTarget.value)}
      />
      {problem !== null && (
        <p className="ag-form-problem" role="alert">
          {problem}
        </p>
      )}
      <div className="ag-form-actions">
        <span className="ag-form-gap" />
        <Button type="submit" size={28} variant="primary" loading={busy}>
          {s.appSave}
        </Button>
      </div>
    </form>
  );
}

function Apps({ labelId }: { readonly labelId: string }) {
  const s = useStrings(agentsStrings);
  const apps = useApps();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size={28} variant="outline" aria-describedby={labelId} onClick={() => setOpen(true)}>
        {s.appsManage(apps.apps.length)}
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title={s.settingsApps} size="md">
        <div className="ag-apps">
          {apps.phase === 'error' && <p className="ag-detail-note">{apps.error}</p>}
          {apps.phase === 'ready' && apps.apps.length === 0 && (
            <p className="ag-detail-note">{s.appNone}</p>
          )}
          {apps.apps.length > 0 && (
            <ul className="ag-apps-list">
              {apps.apps.map((app) => (
                <AppRow key={app.id} app={app} />
              ))}
            </ul>
          )}
          <AddApp />
        </div>
      </Dialog>
    </>
  );
}

export const agentsSection: SettingsSection = {
  id: 'agents',
  label: (language) => agentsStrings[language].agents,
  rows: [
    {
      id: 'catchUpMissed',
      label: (language) => agentsStrings[language].settingsCatchUp,
      control: { kind: 'custom', Component: CatchUp },
    },
    numberRow('messageDepth', 'settingsDepth', Depth),
    numberRow('messagesPerHour', 'settingsPerHour', PerHour),
    numberRow('replyMinutes', 'settingsReply', Reply),
    numberRow('memoryBudget', 'settingsBudget', Budget),
    {
      id: 'apps',
      label: (language) => agentsStrings[language].settingsApps,
      keywords: (language) => [agentsStrings[language].appAdd],
      control: { kind: 'custom', Component: Apps },
    },
  ],
};
