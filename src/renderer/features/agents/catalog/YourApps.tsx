/**
 * Your apps, the first part of Settings › Apps: one row per app connected,
 * where it stands, how many agents it reaches, and the one thing to do.
 */
import { useState } from 'react';
import type { AppTest, ConnectedApp } from '../../../../shared/agents';
import { catalogApp } from '../../../../shared/app-catalog';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { confirm } from '../../../ui/ConfirmDialog';
import { fail } from '../actions';
import { showComputer, signInOnComputer, siteOf } from '../sites';
import { useAgents } from '../store';
import { type AgentsStrings, agentsStrings } from '../strings';
import { KeyField, UsedBy } from './EntryCard';
import { entryStrings } from './entries/strings';
import {
  AppState,
  AppTile,
  accountStateWords,
  connectedWords,
  serviceOf,
  siteStateWords,
  summary,
} from './parts';
import { type AppsStrings, appsStrings } from './strings';

// ------------------------------------------------------------ your apps

function removeApp(app: ConnectedApp, s: AppsStrings): void {
  void confirm({
    title: s.removeTitle(app.name),
    body: app.transport.kind === 'site' ? s.siteRemoveBody : s.removeBody,
    confirmLabel: s.remove,
    danger: true,
  }).then((yes) => {
    if (yes) void host.call('agents.removeApp', { id: app.id }).catch(fail);
  });
}

function RemoveButton({ app }: { readonly app: ConnectedApp }) {
  const s = useStrings(appsStrings);
  return (
    <Button size={28} variant="danger" data-action="remove-app" onClick={() => removeApp(app, s)}>
      {s.remove}
    </Button>
  );
}

function useTest(app: ConnectedApp): { testing: boolean; test: () => void } {
  const [testing, setTesting] = useState(false);
  const test = (): void => {
    setTesting(true);
    host
      .call('agents.testApp', { id: app.id })
      .catch(fail)
      .finally(() => setTesting(false));
  };
  return { testing, test };
}

/** An app signed in with its own account: where its sign-in stands and the one thing to do. */
export function AccountRow({ app }: { readonly app: ConnectedApp }) {
  const s = useStrings(appsStrings);
  const { testing, test } = useTest(app);
  const state = app.signIn?.state ?? 'failed';
  const reconnect = (): void => {
    void host.call('agents.reconnectApp', { id: app.id }).catch(fail);
  };
  return (
    <li className="ag-app" data-app={app.name} data-state={state}>
      <AppTile name={app.name} service={serviceOf(app)} />
      <div className="ag-app-text">
        <span className="ag-app-name">{app.name}</span>
        <AppState
          state={state}
          words={state === 'connected' ? connectedWords(app, s) : accountStateWords(app, s)}
        />
      </div>
      {state !== 'signingIn' && state !== 'failed' && <UsedBy app={app} />}
      {state === 'signingIn' && (
        <Button
          size={28}
          variant="outline"
          data-action="stop-sign-in"
          onClick={() => void host.call('agents.cancelSignIn', { id: app.id }).catch(fail)}
        >
          {s.stop}
        </Button>
      )}
      {state === 'connected' && (
        <Button size={28} variant="outline" loading={testing} onClick={test}>
          {s.test}
        </Button>
      )}
      {state === 'lapsed' && (
        <Button size={28} variant="outline" data-action="reconnect" onClick={reconnect}>
          {s.reconnect}
        </Button>
      )}
      {state === 'failed' && (
        <Button size={28} variant="outline" data-action="try-again" onClick={reconnect}>
          {s.tryAgain}
        </Button>
      )}
      {state !== 'signingIn' && <RemoveButton app={app} />}
    </li>
  );
}

/** An app connected with a key: where it stands, a new key when it is refused, and Remove. */
export function KeyRow({ app }: { readonly app: ConnectedApp }) {
  const s = useStrings(appsStrings);
  const w = useStrings(entryStrings);
  const { testing, test } = useTest(app);
  const [renewing, setRenewing] = useState(false);
  const state = app.signIn?.state ?? 'failed';
  const service = serviceOf(app);
  const entry = service === null ? null : catalogApp(service);
  return (
    <li className="ag-app" data-app={app.name} data-state={state} data-key="">
      <AppTile name={app.name} service={service} />
      <div className="ag-app-text">
        <span className="ag-app-name">{app.name}</span>
        <AppState
          state={state}
          words={state === 'connected' ? connectedWords(app, s) : accountStateWords(app, s, w)}
        />
        {renewing && (
          <KeyField target={{ id: app.id }} entry={entry} onConnected={() => setRenewing(false)} />
        )}
      </div>
      {state !== 'signingIn' && <UsedBy app={app} />}
      {state === 'connected' && (
        <Button size={28} variant="outline" loading={testing} onClick={test}>
          {s.test}
        </Button>
      )}
      {state !== 'signingIn' && !renewing && (
        <Button size={28} variant="outline" data-action="new-key" onClick={() => setRenewing(true)}>
          {w.keyNew}
        </Button>
      )}
      {state !== 'signingIn' && <RemoveButton app={app} />}
    </li>
  );
}

/**
 * A site signed in to on an agent's computer: on whose computer, where the
 * sign-in stands, what that agent can do there, and the one thing to do.
 */
export function SiteRow({ app }: { readonly app: ConnectedApp }) {
  const s = useStrings(appsStrings);
  const { agents } = useAgents();
  const [busy, setBusy] = useState(false);
  const site = siteOf(app);
  if (site === null) return null;
  const agent = agents.find((entry) => entry.id === site.agentId);
  const name = agent?.name ?? '';
  const state = app.signIn?.state ?? 'failed';
  const run = (work: Promise<unknown>): void => {
    setBusy(true);
    work.catch(fail).finally(() => setBusy(false));
  };
  const again = (): void => run(signInOnComputer(site.agentId, { id: app.id }));
  return (
    <li className="ag-app" data-app={app.name} data-state={state} data-site="">
      <AppTile name={app.name} service={serviceOf(app)} />
      <div className="ag-app-text">
        <span className="ag-app-name">{app.name}</span>
        <AppState state={state} words={siteStateWords(app, name, s)} />
        {state === 'connected' && <span className="ag-app-where">{s.siteCan(name, app.name)}</span>}
        {/* Not signed in: what Google says of a browser inside an app, said once, here, beside
            Sign in again. */}
        {state === 'failed' && serviceOf(app) === 'gmail' && (
          <span className="ag-app-where">{s.gmailRefusal}</span>
        )}
      </div>
      {state === 'connected' && (
        <Button
          size={28}
          variant="outline"
          loading={busy}
          data-action="sign-out"
          onClick={() => run(host.call('agents.signOutSite', { id: app.id }))}
        >
          {s.signOut}
        </Button>
      )}
      {state === 'signingIn' && (
        <Button
          size={28}
          variant="outline"
          data-action="open-computer"
          onClick={() => {
            const tabId = app.signIn?.tabId ?? null;
            if (tabId === null) again();
            else showComputer(site.agentId, tabId);
          }}
        >
          {s.openComputer}
        </Button>
      )}
      {(state === 'lapsed' || state === 'failed') && (
        <Button
          size={28}
          variant="outline"
          loading={busy}
          data-action="sign-in-again"
          onClick={again}
        >
          {s.signInAgain}
        </Button>
      )}
      {state !== 'signingIn' && <RemoveButton app={app} />}
    </li>
  );
}

/** Why the last test failed, in the page's language; an unknown cause keeps the engine's words. */
function testWords(test: AppTest, s: AgentsStrings): string {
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

/** An app added by its address or its command: tested and removed here. */
export function CustomRow({ app }: { readonly app: ConnectedApp }) {
  const s = useStrings(agentsStrings);
  const w = useStrings(appsStrings);
  const { testing, test } = useTest(app);
  const last = app.lastTest;
  return (
    <li className="ag-app" data-app={app.name}>
      <AppTile name={app.name} service={null} />
      <div className="ag-app-text">
        <span className="ag-app-name">
          {app.name}
          <span className="ag-app-tag">{w.custom}</span>
        </span>
        <span className="ag-app-where">{summary(app)}</span>
        {last !== null && (
          <span className="ag-app-test" data-ok={last.ok ? '' : undefined}>
            {last.ok ? s.appOk(last.tools.length) : testWords(last, s)}
          </span>
        )}
      </div>
      <UsedBy app={app} />
      <Button size={28} variant="outline" loading={testing} onClick={test}>
        {s.appTest}
      </Button>
      <RemoveButton app={app} />
    </li>
  );
}
