/**
 * A listed service in the catalogue: its cell (mark, name, state), which opens
 * its page in the same pane. Also the key field and the switches of the agents
 * an app reaches, which the pages use.
 */
import { type FormEvent, useId, useState } from 'react';
import type { AppKeyResult, AppSignState, ConnectedApp } from '../../../../shared/agents';
import { type CatalogApp, wayOf } from '../../../../shared/app-catalog';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { Input } from '../../../ui/Input';
import { Switch } from '../../../ui/Switch';
import { fail, messageOf } from '../actions';
import { siteOf } from '../sites';
import { useAgents } from '../store';
import { type EntryStrings, entryStrings } from './entries/strings';
import { connectedAs, entryState, keyFailureWords, keyHint } from './listing';
import { AppTile, Problem } from './parts';
import { type AppsStrings, appsStrings } from './strings';
import { openEntry } from './view';

// ------------------------------------------------------------ catalogue

/** A short state under an entry's name: only when it is connected, or on its way. */
function cellState(
  entry: CatalogApp,
  apps: readonly ConnectedApp[],
  s: AppsStrings,
  w: EntryStrings,
): { state: AppSignState; words: string } | null {
  // What the app holds (a sign-in, a key) speaks first; else a sign-in on an agent's computer.
  const all = connectedAs(entry, apps);
  const held = all.filter((app) => siteOf(app) === null);
  const state = entryState(entry, held);
  if (state !== null) {
    const words =
      state === 'connected' ? s.connected : state === 'signingIn' ? s.signingIn : s.lapsed;
    return { state, words };
  }
  return entryState(entry, all) === 'connected'
    ? { state: 'connected', words: w.signedInShort }
    : null;
}

/** A listed service: its mark, its name and its state; the rest on its page. */
export function EntryCell({
  entry,
  apps,
}: {
  readonly entry: CatalogApp;
  readonly apps: readonly ConnectedApp[];
}) {
  const s = useStrings(appsStrings);
  const w = useStrings(entryStrings);
  const state = cellState(entry, apps, s, w);
  return (
    <li className="ag-cell-item">
      <button
        type="button"
        className="ag-cell"
        data-service={entry.id}
        data-way={wayOf(entry)}
        data-state={state?.state}
        onClick={() => openEntry(entry.id)}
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
    </li>
  );
}

// ------------------------------------------------------------ key field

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
    <form className="ag-own-form" onSubmit={submit} data-key-for={entry?.id ?? 'address'}>
      {/* First where to get it, then where to put it. */}
      <span className="ag-key-hint" id={`${ids}hint`}>
        {keyHint(entry?.id ?? null, w)}
      </span>
      {page !== null && entry !== null && (
        <a className="ag-link" href={page} target="_blank" rel="noreferrer">
          {w.keyMake(entry.name)}
        </a>
      )}
      <label className="ag-field-label" htmlFor={`${ids}key`}>
        {w.key}
      </label>
      <Input
        id={`${ids}key`}
        size={28}
        type="password"
        autoComplete="off"
        spellCheck={false}
        aria-describedby={`${ids}hint`}
        invalid={problem !== null}
        value={key}
        onChange={(event) => setKey(event.currentTarget.value)}
      />
      {problem !== null && <Problem>{problem}</Problem>}
      <span className="ag-own-actions">
        <Button type="submit" size={28} variant="primary" loading={busy} data-action="connect-key">
          {s.connect}
        </Button>
      </span>
      <span className="ag-help">{w.keyKept}</span>
    </form>
  );
}

// ------------------------------------------------------------ use with

/** The agents an app reaches, one switch each, as rows of its page. */
export function UseWith({ app }: { readonly app: ConnectedApp }) {
  const w = useStrings(entryStrings);
  const { agents } = useAgents();
  const ids = useId();
  if (agents.length === 0) return <p className="ag-page-note">{w.useNeedsAgent}</p>;
  return (
    <ul className="ag-use-list" data-app={app.name}>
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
  );
}
