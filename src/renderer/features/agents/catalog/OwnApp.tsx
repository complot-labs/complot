/**
 * The person's own app, for a service whose server lets in only apps
 * registered with it: three steps in words (where to register it, the address
 * it returns to with a Copy control, what to tick), a link that opens the
 * service's own page in the system browser, and its client ID and, where the
 * service gives one, its secret. The secret goes to the host once; the host
 * seals it with the sign-in, never shows it again, and forgets it on Remove.
 */
import { type FormEvent, useId, useState } from 'react';
import { type CatalogApp, ownAppRedirect } from '../../../../shared/app-catalog';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { CopyButton } from '../../../ui/CopyButton';
import { Input } from '../../../ui/Input';
import { messageOf } from '../actions';
import { entryStrings } from './entries/strings';
import { ownAppWords } from './listing';
import { Problem } from './parts';
import { appsStrings } from './strings';

/** The address the service sends the person back to, with a Copy control. */
export function ReturnAddress() {
  const w = useStrings(entryStrings);
  const address = ownAppRedirect();
  return (
    <span className="ag-address">
      <code className="ag-address-text">{address}</code>
      <CopyButton text={address} label={w.ownCopy} size={24} />
    </span>
  );
}

export function OwnAppSetup({
  entry,
  clientId: given = '',
  focus = null,
}: {
  readonly entry: CatalogApp;
  /** The client ID already given, when the person pastes the secret again. */
  readonly clientId?: string;
  /** The field to start in, when the service refused what it holds. */
  readonly focus?: 'id' | 'secret' | null;
}) {
  const s = useStrings(appsStrings);
  const w = useStrings(entryStrings);
  const ids = useId();
  const own = ownAppWords(entry, w);
  const takesSecret = entry.ownApp?.secret === true;
  const [clientId, setClientId] = useState(focus === 'id' ? '' : given);
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState<'id' | 'secret' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const id = clientId.trim();
    const lacking = id === '' ? 'id' : takesSecret && secret.trim() === '' ? 'secret' : null;
    setMissing(lacking);
    if (lacking !== null) {
      setProblem(w.ownMissing(lacking === 'id' ? own.clientId : own.secret));
      return;
    }
    setBusy(true);
    setProblem(null);
    host
      .call('agents.connectOwnApp', {
        service: entry.id,
        clientId: id,
        secret: takesSecret ? secret.trim() : null,
      })
      .then(() => setSecret(''))
      .catch((error: unknown) => setProblem(messageOf(error)))
      .finally(() => setBusy(false));
  };

  return (
    <section className="ag-own" data-own-app={entry.id} aria-label={w.ownSteps}>
      <h4 className="ag-page-label">{w.ownSteps}</h4>
      <ol className="ag-steps">
        <li>
          <span>{own.steps[0]}</span>
          <a
            className="ag-link"
            href={entry.ownApp?.page}
            target="_blank"
            rel="noreferrer"
            data-action="open-developer-page"
          >
            {own.link}
          </a>
        </li>
        <li>
          <span>{own.steps[1]}</span>
          {own.addsAddress && <ReturnAddress />}
        </li>
        {/* An app whose page opens filled in has two steps. */}
        {own.steps.slice(2).map((step) => (
          <li key={step}>
            <span>{step}</span>
          </li>
        ))}
      </ol>
      <form className="ag-own-form" onSubmit={submit} data-form="own-app">
        <label className="ag-field-label" htmlFor={`${ids}id`}>
          {own.clientId}
        </label>
        <Input
          id={`${ids}id`}
          size={28}
          autoComplete="off"
          spellCheck={false}
          autoFocus={focus === 'id'}
          invalid={missing === 'id'}
          value={clientId}
          onChange={(event) => setClientId(event.currentTarget.value)}
        />
        {takesSecret && (
          <>
            <label className="ag-field-label" htmlFor={`${ids}secret`}>
              {own.secret}
            </label>
            <Input
              id={`${ids}secret`}
              size={28}
              type="password"
              autoComplete="off"
              spellCheck={false}
              autoFocus={focus === 'secret'}
              invalid={missing === 'secret'}
              value={secret}
              onChange={(event) => setSecret(event.currentTarget.value)}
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
            data-action="connect-own"
          >
            {s.connect}
          </Button>
        </span>
        {takesSecret && <span className="ag-help">{w.ownSecretKept}</span>}
      </form>
    </section>
  );
}
