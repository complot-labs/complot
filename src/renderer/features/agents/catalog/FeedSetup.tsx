/**
 * A calendar, read at the private address its service gives the person: where
 * it is in the service's settings, and one field for it. The address opens the
 * calendar to whoever has it, so it goes to the host once, is kept as a key
 * is, and never comes back.
 */
import { type FormEvent, useId, useState } from 'react';
import type { AppKeyResult, ConnectedApp } from '../../../../shared/agents';
import type { CatalogApp } from '../../../../shared/app-catalog';
import { host } from '../../../lib/host';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { Input } from '../../../ui/Input';
import { messageOf } from '../actions';
import { entryStrings } from './entries/strings';
import { feedFailureWords, feedWords } from './listing';
import { Problem } from './parts';
import { appsStrings } from './strings';

export function FeedSetup({
  entry,
  app = null,
  onConnected,
}: {
  readonly entry: CatalogApp;
  /** The calendar connected before, whose address is given again. */
  readonly app?: ConnectedApp | null;
  readonly onConnected?: () => void;
}) {
  const s = useStrings(appsStrings);
  const w = useStrings(entryStrings);
  const ids = useId();
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const own = feedWords(entry, w, useLanguage());
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const given = address.trim();
    if (given === '') {
      setProblem(w.feedWrong(entry.name));
      return;
    }
    setBusy(true);
    setProblem(null);
    host
      .call('agents.connectAppKey', {
        ...(app === null ? { service: entry.id } : { id: app.id }),
        key: given,
      })
      .then((result: AppKeyResult) => {
        if (result.failed !== null) {
          setProblem(feedFailureWords(result.failed, result.detail, entry, w));
          return;
        }
        setAddress('');
        onConnected?.();
      })
      .catch((error: unknown) => setProblem(messageOf(error)))
      .finally(() => setBusy(false));
  };
  const link = (
    <a
      className="ag-link"
      href={entry.feed?.page}
      target="_blank"
      rel="noreferrer"
      data-action="open-calendar-settings"
    >
      {w.feedOpen}
    </a>
  );
  return (
    <section className="ag-own" data-feed={entry.id} aria-label={w.ownSteps}>
      {app === null && (
        <>
          <h4 className="ag-page-label">{w.ownSteps}</h4>
          <ol className="ag-steps">
            <li>
              <span>{own[0]}</span>
              {link}
            </li>
            <li>
              <span>{own[1]}</span>
            </li>
          </ol>
        </>
      )}
      <form className="ag-own-form" onSubmit={submit} data-form="feed">
        <label className="ag-field-label" htmlFor={`${ids}feed`}>
          {w.feedAddress}
        </label>
        <Input
          id={`${ids}feed`}
          size={28}
          type="password"
          autoComplete="off"
          spellCheck={false}
          aria-describedby={`${ids}hint`}
          invalid={problem !== null}
          value={address}
          onChange={(event) => setAddress(event.currentTarget.value)}
        />
        {app !== null && link}
        {problem !== null && <Problem>{problem}</Problem>}
        <span className="ag-own-actions">
          <Button
            type="submit"
            size={28}
            variant="primary"
            loading={busy}
            data-action="connect-feed"
          >
            {s.connect}
          </Button>
        </span>
        <span className="ag-help" id={`${ids}hint`}>
          {w.feedHint}
        </span>
      </form>
    </section>
  );
}
