/**
 * Under the app's own list, once the person searched it: connectors from the
 * public registry of tool servers. Nothing is asked of the registry until the
 * person presses its line; then only the words typed are sent, and a change of
 * the words asks again. The service's own server says the domain it is at;
 * anyone else's says who made it, and connecting it asks.
 */
import { type FormEvent, useEffect, useId, useState } from 'react';
import type { AppKeyResult, FoundConnector } from '../../../../shared/agents';
import { namesKnownService } from '../../../../shared/app-catalog';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { useStore } from '../../../lib/store';
import { Button } from '../../../ui/Button';
import { confirm } from '../../../ui/ConfirmDialog';
import { Icon } from '../../../ui/Icon';
import { Input } from '../../../ui/Input';
import { Spinner } from '../../../ui/Spinner';
import { fail, messageOf } from '../actions';
import { entryStrings } from './entries/strings';
import { keyFailureWords } from './listing';
import { AppTile, Problem } from './parts';
import { appsStrings } from './strings';
import { appsView, openAddedApp, openFound } from './view';

/** How long the words rest before the registry is asked again. */
const REST_MS = 400;

type Answer =
  | { readonly phase: 'asking' }
  | { readonly phase: 'failed' }
  | { readonly phase: 'ready'; readonly found: readonly FoundConnector[] };

export function MoreConnectors({ query }: { readonly query: string }) {
  const w = useStrings(entryStrings);
  const words = query.trim();
  const on = useStore(appsView).registry;
  const [asked, setAsked] = useState(0);
  const [answer, setAnswer] = useState<Answer | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `asked` is the person's Try again
  useEffect(() => {
    if (!on || words.length < 2 || namesKnownService(words)) {
      setAnswer(null);
      return;
    }
    let left = false;
    setAnswer({ phase: 'asking' });
    const timer = setTimeout(() => {
      host
        .call('agents.findConnectors', { words })
        .then((result) => {
          if (left) return;
          setAnswer(result.failed ? { phase: 'failed' } : { phase: 'ready', found: result.found });
        })
        .catch(() => {
          if (!left) setAnswer({ phase: 'failed' });
        });
    }, REST_MS);
    return () => {
      left = true;
      clearTimeout(timer);
    };
  }, [on, words, asked]);

  // A service the catalogue answers for is not looked for anywhere else.
  if (words.length < 2 || namesKnownService(words)) return null;
  if (!on || answer === null) {
    return (
      <button
        type="button"
        className="ag-any"
        data-action="search-registry"
        onClick={() => appsView.set((before) => ({ ...before, registry: true }))}
      >
        <span className="ag-tile" data-size={28} aria-hidden="true">
          <Icon name="search" size={14} />
        </span>
        <span className="ag-app-name">{w.moreSearch(words)}</span>
      </button>
    );
  }
  return (
    <section className="ag-apps-group" data-block="registry" aria-label={w.more}>
      <h3 className="ui-settings-label">{w.more}</h3>
      {answer.phase === 'asking' && (
        <p className="ag-more-line" role="status">
          <Spinner size={12} />
          {w.moreSearching}
        </p>
      )}
      {answer.phase === 'failed' && (
        <span className="ag-more-line">
          <Problem>{w.moreFailed}</Problem>
          <Button
            size={28}
            variant="quiet"
            data-action="registry-again"
            onClick={() => setAsked((n) => n + 1)}
          >
            {w.moreAgain}
          </Button>
        </span>
      )}
      {answer.phase === 'ready' && answer.found.length === 0 && (
        <p className="ag-more-line">{w.moreNone(words)}</p>
      )}
      {answer.phase === 'ready' && answer.found.length > 0 && (
        <div className="ui-settings-card">
          <ul className="ag-apps-list">
            {answer.found.map((one) => (
              <li key={one.id} className="ag-app-item">
                <button
                  type="button"
                  className="ag-app"
                  data-connector={one.id}
                  data-own={one.service || undefined}
                  onClick={() => openFound(one)}
                >
                  <AppTile name={one.title} service={null} />
                  <span className="ag-app-text">
                    <span className="ag-app-name">{one.title}</span>
                    <span className="ag-app-line">
                      <span>{one.service ? one.publisher : w.moreBy(one.publisher)}</span>
                    </span>
                  </span>
                  <Icon name="chevron-right" size={14} className="ag-app-go" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** A connector of the registry, before it is connected: who runs it, what it says it does, Connect. */
export function FoundPage({ found }: { readonly found: FoundConnector }) {
  const s = useStrings(appsStrings);
  const w = useStrings(entryStrings);
  const ids = useId();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const send = async (): Promise<void> => {
    const given = key.trim();
    if (found.key && given === '') {
      setProblem(w.keyPaste);
      return;
    }
    if (!found.service) {
      const yes = await confirm({
        title: w.foundConfirm(found.title, found.publisher),
        body: w.foundConfirmBody(found.publisher),
        confirmLabel: s.connect,
      });
      if (!yes) return;
    }
    setBusy(true);
    setProblem(null);
    try {
      const result: AppKeyResult = await host.call('agents.connectFound', {
        id: found.id,
        key: found.key ? given : null,
        confirmed: !found.service,
      });
      if (result.failed !== null) setProblem(keyFailureWords(result.failed, result.detail, w));
      else if (result.app !== null) openAddedApp(result.app.id);
    } catch (error) {
      if (found.key) setProblem(messageOf(error));
      else fail(error);
    } finally {
      setBusy(false);
    }
  };
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    void send();
  };
  return (
    <div className="ag-page" data-page="found" data-connector={found.id}>
      <header className="ag-page-head">
        <AppTile name={found.title} service={null} size={40} />
        <span className="ag-page-title">
          <h3 className="ag-page-name">{found.title}</h3>
          <span className="ag-page-way">
            {found.service ? w.foundOwn(found.publisher) : w.foundOther(found.publisher)}
          </span>
        </span>
      </header>
      {found.line !== '' && <p className="ag-page-what">{found.line}</p>}
      {!found.service && <p className="ag-page-note">{w.foundOtherNote(found.publisher)}</p>}
      <form className="ag-page-step ag-own-form" onSubmit={submit} data-form="found">
        {found.key && (
          <>
            <label className="ag-field-label" htmlFor={`${ids}key`}>
              {w.key}
            </label>
            <Input
              id={`${ids}key`}
              size={28}
              type="password"
              autoComplete="off"
              spellCheck={false}
              invalid={problem !== null}
              value={key}
              onChange={(event) => setKey(event.currentTarget.value)}
            />
          </>
        )}
        {problem !== null && <Problem>{problem}</Problem>}
        <span className="ag-own-actions">
          <Button
            type="submit"
            size={28}
            variant="primary"
            loading={busy}
            data-action="connect-found"
          >
            {s.connect}
          </Button>
        </span>
        {found.key && <span className="ag-help">{w.keyKept}</span>}
      </form>
    </div>
  );
}
