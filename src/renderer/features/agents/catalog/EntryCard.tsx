/**
 * A listed service in the catalogue: its cell (mark, name, state) and the card
 * that opens from it, with what it does, how it connects and the one thing to
 * do: Connect, a key, or a sign-in on an agent's computer. Also the key field
 * and the switches of the agents an app reaches, which Your apps uses too.
 */
import { type FormEvent, useId, useState } from 'react';
import type { AppKeyResult, AppSignState, ConnectedApp } from '../../../../shared/agents';
import { type CatalogApp, wayOf } from '../../../../shared/app-catalog';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { Input } from '../../../ui/Input';
import { Popover } from '../../../ui/Popover';
import { Switch } from '../../../ui/Switch';
import { fail, messageOf } from '../actions';
import { signInOnComputer, siteOf } from '../sites';
import { useAgents } from '../store';
import { type EntryStrings, entryStrings } from './entries/strings';
import { connectedAs, entryLine, entryState, keyFailureWords, keyHint, wayLine } from './listing';
import { AppState, AppTile, accountStateWords, connectedWords } from './parts';
import { type AppsStrings, appsStrings } from './strings';

// ------------------------------------------------------------ catalogue

/** A short state under an entry's name: only when it is connected, or on its way. */
function cellState(
  entry: CatalogApp,
  apps: readonly ConnectedApp[],
  s: AppsStrings,
  w: EntryStrings,
): { state: AppSignState; words: string } | null {
  const state = entryState(entry, apps);
  if (state === null) return null;
  if (wayOf(entry) === 'browser') {
    return state === 'connected' ? { state, words: w.signedInShort } : null;
  }
  const words =
    state === 'connected' ? s.connected : state === 'signingIn' ? s.signingIn : s.lapsed;
  return { state, words };
}

/** A listed service: its mark, its name and its state; the rest in its card. */
export function EntryCell({
  entry,
  apps,
}: {
  readonly entry: CatalogApp;
  readonly apps: readonly ConnectedApp[];
}) {
  const s = useStrings(appsStrings);
  const w = useStrings(entryStrings);
  const [open, setOpen] = useState(false);
  const state = cellState(entry, apps, s, w);
  return (
    <li className="ag-cell-item">
      <Popover
        open={open}
        onOpenChange={setOpen}
        title={entry.name}
        className="ag-entry"
        trigger={
          <button
            type="button"
            className="ag-cell"
            data-service={entry.id}
            data-way={wayOf(entry)}
            data-state={state?.state}
          >
            <AppTile name={entry.name} service={entry.id} />
            <span className="ag-cell-text">
              <span className="ag-cell-name">{entry.name}</span>
              {state !== null && (
                <span className="ag-cell-state" data-state={state.state}>
                  {state.words}
                </span>
              )}
            </span>
          </button>
        }
      >
        {open && <EntryCard entry={entry} apps={apps} />}
      </Popover>
    </li>
  );
}

/** What a listed service does, how it connects, and the one thing to do. */
function EntryCard({
  entry,
  apps,
}: {
  readonly entry: CatalogApp;
  readonly apps: readonly ConnectedApp[];
}) {
  const w = useStrings(entryStrings);
  return (
    <div className="ag-entry-body" data-service={entry.id}>
      <p className="ag-entry-line">{entryLine(entry.id, w)}</p>
      <p className="ag-entry-way">{wayLine(entry, w)}</p>
      {wayOf(entry) === 'browser' ? (
        <BrowserWay entry={entry} apps={apps} />
      ) : (
        <ServerWay entry={entry} apps={apps} />
      )}
    </div>
  );
}

/** A service used in an agent's browser: said plainly, then on whose computer to sign in. */
function BrowserWay({
  entry,
  apps,
}: {
  readonly entry: CatalogApp;
  readonly apps: readonly ConnectedApp[];
}) {
  const s = useStrings(appsStrings);
  const w = useStrings(entryStrings);
  const { agents } = useAgents();
  const [busy, setBusy] = useState<string | null>(null);
  const sites = connectedAs(entry, apps).filter((app) => siteOf(app) !== null);
  const signedIn = sites.filter((app) => app.signIn?.state === 'connected');
  const waiting = agents.filter((agent) => !sites.some((app) => siteOf(app)?.agentId === agent.id));
  return (
    <>
      <p className="ag-entry-why">{w.browserWhy}</p>
      {signedIn.length > 0 && <AppState state="connected" words={w.signedInOn(signedIn.length)} />}
      {agents.length === 0 ? (
        <p className="ag-entry-note">{w.browserNeedsAgent}</p>
      ) : (
        waiting.length > 0 && (
          <div className="ag-entry-actions" data-column="">
            {waiting.map((agent) => (
              <Button
                key={agent.id}
                size={28}
                variant="outline"
                icon="app-window"
                loading={busy === agent.id}
                data-action="sign-in-site"
                onClick={() => {
                  setBusy(agent.id);
                  signInOnComputer(agent.id, { service: entry.id })
                    .catch(fail)
                    .finally(() => setBusy(null));
                }}
              >
                {s.onComputerOf(agent.name)}
              </Button>
            ))}
          </div>
        )
      )}
    </>
  );
}

/** A service's own server: Connect with a sign-in, a key, or where its connection stands. */
function ServerWay({
  entry,
  apps,
}: {
  readonly entry: CatalogApp;
  readonly apps: readonly ConnectedApp[];
}) {
  const s = useStrings(appsStrings);
  const w = useStrings(entryStrings);
  const [byKey, setByKey] = useState(entry.signIn === false);
  const [busy, setBusy] = useState(false);
  const own = connectedAs(entry, apps).find((app) => siteOf(app) === null);

  if (own !== undefined) {
    const state = own.signIn?.state ?? 'failed';
    return (
      <>
        <AppState
          state={state}
          words={state === 'connected' ? connectedWords(own, s) : accountStateWords(own, s, w)}
        />
        {own.transport.kind === 'key' && state === 'lapsed' && (
          <KeyField target={{ id: own.id }} entry={entry} />
        )}
        {own.transport.kind === 'account' && (state === 'lapsed' || state === 'failed') && (
          <div className="ag-entry-actions">
            <Button
              size={28}
              variant="outline"
              data-action="reconnect"
              onClick={() => void host.call('agents.reconnectApp', { id: own.id }).catch(fail)}
            >
              {state === 'lapsed' ? s.reconnect : s.tryAgain}
            </Button>
          </div>
        )}
        {(state === 'connected' || state === 'lapsed') && <UseWith app={own} />}
      </>
    );
  }

  if (byKey) {
    return (
      <>
        <KeyField target={{ service: entry.id }} entry={entry} />
        {entry.signIn !== false && (
          <div className="ag-entry-actions">
            <Button size={24} variant="quiet" onClick={() => setByKey(false)}>
              {w.useSignIn}
            </Button>
          </div>
        )}
      </>
    );
  }

  return (
    <div className="ag-entry-actions">
      <Button
        size={28}
        variant="primary"
        loading={busy}
        data-action="connect"
        onClick={() => {
          setBusy(true);
          host
            .call('agents.connectApp', { service: entry.id })
            .catch(fail)
            .finally(() => setBusy(false));
        }}
      >
        {s.connect}
      </Button>
      {entry.key !== undefined && (
        <Button size={28} variant="quiet" data-action="use-key" onClick={() => setByKey(true)}>
          {w.useKey}
        </Button>
      )}
    </div>
  );
}

type KeyTarget = { readonly service: string } | { readonly id: string };

/**
 * The key field: pasted, sent once to the host, which asks the service's
 * server with it and keeps it only if it worked. It is never read back.
 */
export function KeyField({
  target,
  entry,
  onConnected,
}: {
  readonly target: KeyTarget;
  readonly entry: CatalogApp | null;
  readonly onConnected?: (app: ConnectedApp) => void;
}) {
  const s = useStrings(appsStrings);
  const w = useStrings(entryStrings);
  const ids = useId();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const given = key.trim();
    if (given === '') {
      setProblem(w.keyPaste);
      return;
    }
    setBusy(true);
    setProblem(null);
    host
      .call('agents.connectAppKey', { ...target, key: given })
      .then((result: AppKeyResult) => {
        if (result.failed !== null) {
          setProblem(keyFailureWords(result.failed, result.detail, w));
          return;
        }
        setKey('');
        if (result.app !== null) onConnected?.(result.app);
      })
      .catch((error: unknown) => setProblem(messageOf(error)))
      .finally(() => setBusy(false));
  };
  const page = entry?.key?.page ?? null;
  return (
    <form className="ag-key" onSubmit={submit} data-key-for={entry?.id ?? 'address'}>
      <label className="ag-entry-label" htmlFor={`${ids}key`}>
        {w.key}
      </label>
      <span className="ag-key-row">
        <Input
          id={`${ids}key`}
          size={28}
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder={w.keyPaste}
          aria-describedby={`${ids}hint`}
          invalid={problem !== null}
          fieldClassName="ag-key-field"
          value={key}
          onChange={(event) => setKey(event.currentTarget.value)}
        />
        <Button type="submit" size={28} variant="primary" loading={busy} data-action="connect-key">
          {s.connect}
        </Button>
      </span>
      {problem !== null && (
        <p className="ag-form-problem" role="alert">
          {problem}
        </p>
      )}
      <span className="ag-key-help" id={`${ids}hint`}>
        {keyHint(entry?.id ?? null, w)}
        {page !== null && entry !== null && (
          <>
            {' · '}
            <a href={page} target="_blank" rel="noreferrer">
              {w.keyMake(entry.name)}
            </a>
          </>
        )}
      </span>
      <span className="ag-key-kept">{w.keyKept}</span>
    </form>
  );
}

/** The agents an app reaches, one switch each. */
function UseWith({ app }: { readonly app: ConnectedApp }) {
  const w = useStrings(entryStrings);
  const { agents } = useAgents();
  const ids = useId();
  return (
    <div className="ag-use-with" data-app={app.name}>
      <span className="ag-entry-label">{w.useWith}</span>
      {agents.length === 0 ? (
        <p className="ag-entry-note">{w.useNeedsAgent}</p>
      ) : (
        <ul className="ag-use-list">
          {agents.map((agent) => (
            <li key={agent.id} className="ag-use-row">
              <span id={`${ids}${agent.id}`} className="ag-use-name">
                {agent.name}
              </span>
              <Switch
                labelledBy={`${ids}${agent.id}`}
                checked={app.grants.some(
                  (grant) => grant.kind === 'agent' && grant.agentId === agent.id,
                )}
                onCheckedChange={(on) =>
                  void host
                    .call('agents.grantApp', {
                      id: app.id,
                      grant: { kind: 'agent', agentId: agent.id },
                      granted: on,
                    })
                    .catch(fail)
                }
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** How many agents an app reaches, as a quiet button that opens their switches. */
export function UsedBy({ app }: { readonly app: ConnectedApp }) {
  const w = useStrings(entryStrings);
  const count = app.grants.filter((grant) => grant.kind === 'agent').length;
  return (
    <Popover
      title={app.name}
      align="end"
      trigger={
        <Button size={28} variant="quiet" data-action="used-by">
          {w.usedBy(count)}
        </Button>
      }
    >
      <UseWith app={app} />
    </Popover>
  );
}
