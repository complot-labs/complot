/**
 * A store, through the app's own connector: four steps in the service's own
 * words (where to make the app, the scopes to add with a Copy control, where
 * to install it, where its ID and secret are), a link that opens the
 * service's developer page in the system browser, then the store's address
 * and its app's client ID and secret, or an older app's access token. What is
 * given goes to the host once; the host asks the store with it first, seals
 * the secret or the token, and never shows it again. A refusal is said in
 * words with its one action.
 */
import { type FormEvent, useId, useRef, useState } from 'react';
import type { AppStoreResult, ConnectedApp } from '../../../../shared/agents';
import type { CatalogApp } from '../../../../shared/app-catalog';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { CopyButton } from '../../../ui/CopyButton';
import { Input } from '../../../ui/Input';
import { messageOf } from '../actions';
import { entryStrings } from './entries/strings';
import { type StoreAction, storeAddressOf, storeFailureWords, storeWords } from './listing';
import { Problem } from './parts';
import { appsStrings } from './strings';

type Field = 'address' | 'clientId' | 'secret' | 'token';

/** The store's address as the host will read it, for the words of a refusal. */
const domainOf = (value: string): string => {
  const text = value.trim().toLowerCase();
  const admin = /admin\.shopify\.com\/store\/([a-z0-9-]+)/.exec(text);
  if (admin !== null) return `${admin[1]}.myshopify.com`;
  const bare = text.replace(/^https?:\/\//, '').replace(/[/?#].*$/, '');
  return bare.includes('.') ? bare : `${bare}.myshopify.com`;
};

const ADDRESS =
  /^(?:https?:\/\/)?(?:[a-z0-9][a-z0-9-]{0,62}(?:\.myshopify\.com)?|admin\.shopify\.com\/store\/[a-z0-9][a-z0-9-]{0,62})(?:[/?#].*)?$/i;

export function StoreSetup({
  entry,
  app = null,
  onConnected,
}: {
  readonly entry: CatalogApp;
  /** The store connected before, when what it holds is given again: the form alone. */
  readonly app?: ConnectedApp | null;
  readonly onConnected?: (app: ConnectedApp) => void;
}) {
  const s = useStrings(appsStrings);
  const w = useStrings(entryStrings);
  const ids = useId();
  const words = storeWords(entry, w);
  const heldId = app?.transport.kind === 'key' ? (app.transport.clientId ?? null) : null;
  const [byToken, setByToken] = useState(app !== null && heldId === null);
  const [address, setAddress] = useState(app === null ? '' : (storeAddressOf(app) ?? ''));
  const [clientId, setClientId] = useState(heldId ?? '');
  const [secret, setSecret] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState<Field | null>(null);
  const [problem, setProblem] = useState<{
    readonly words: string;
    readonly action: StoreAction | null;
  } | null>(null);
  const fields = {
    address: useRef<HTMLInputElement>(null),
    clientId: useRef<HTMLInputElement>(null),
    secret: useRef<HTMLInputElement>(null),
    token: useRef<HTMLInputElement>(null),
  };
  const focus = (field: Field): void => {
    const input = fields[field].current;
    input?.focus();
    input?.select();
  };

  const send = (): void => {
    const lacking: Field | null = !ADDRESS.test(address.trim())
      ? 'address'
      : byToken
        ? token.trim() === ''
          ? 'token'
          : null
        : clientId.trim() === ''
          ? 'clientId'
          : secret.trim() === ''
            ? 'secret'
            : null;
    setMissing(lacking);
    if (lacking !== null) {
      setProblem({
        words:
          lacking === 'address'
            ? w.storeAddressWrong
            : w.ownMissing(
                lacking === 'token'
                  ? words.token
                  : lacking === 'clientId'
                    ? words.clientId
                    : words.secret,
              ),
        action: null,
      });
      focus(lacking);
      return;
    }
    setBusy(true);
    setProblem(null);
    const target = app === null ? { service: entry.id } : { id: app.id };
    const given = byToken
      ? { token: token.trim() }
      : { clientId: clientId.trim(), secret: secret.trim() };
    host
      .call('agents.connectStore', { ...target, store: address.trim(), ...given })
      .then((result: AppStoreResult) => {
        if (result.failed !== null) {
          setProblem(storeFailureWords(result.failed, result.detail, entry, domainOf(address), w));
          return;
        }
        setSecret('');
        setToken('');
        if (result.app !== null) onConnected?.(result.app);
      })
      .catch((error: unknown) => setProblem({ words: messageOf(error), action: null }))
      .finally(() => setBusy(false));
  };
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    send();
  };

  const act = (action: StoreAction): void => {
    setProblem(null);
    if (action === 'again') send();
    else if (action === 'token') {
      setToken('');
      focus('token');
    } else if (action === 'secret') {
      setSecret('');
      focus('secret');
    } else if (action !== 'page') focus(action);
  };

  const pageLink = (
    <a
      className="ag-link"
      href={entry.store?.page}
      target="_blank"
      rel="noreferrer"
      data-action="open-developer-page"
    >
      {words.link}
    </a>
  );

  const field = (
    name: Field,
    label: string,
    value: string,
    set: (value: string) => void,
    secretValue = false,
  ) => (
    <>
      <label className="ag-field-label" htmlFor={`${ids}${name}`}>
        {label}
      </label>
      <Input
        ref={fields[name]}
        id={`${ids}${name}`}
        size={28}
        type={secretValue ? 'password' : 'text'}
        autoComplete="off"
        spellCheck={false}
        invalid={missing === name}
        data-field={name}
        {...(name === 'address' ? { placeholder: 'your-store.myshopify.com' } : {})}
        value={value}
        onChange={(event) => set(event.currentTarget.value)}
      />
    </>
  );

  return (
    <section className="ag-own" data-store={entry.id} aria-label={w.ownSteps}>
      {app === null && (
        <>
          <h4 className="ag-page-label">{w.ownSteps}</h4>
          <ol className="ag-steps">
            <li>
              <span>{words.steps[0]}</span>
              {pageLink}
            </li>
            <li>
              <span>{words.steps[1]}</span>
              <span className="ag-scopes">
                <code>{words.scopes}</code>
                <CopyButton text={words.scopes.replace(/ /g, '')} label={w.storeCopy} size={24} />
              </span>
              <span className="ag-help">{words.customers}</span>
              {words.fulfil !== '' && <span className="ag-help">{words.fulfil}</span>}
            </li>
            <li>
              <span>{words.steps[2]}</span>
            </li>
            <li>
              <span>{byToken ? w.storeTokenHint : words.steps[3]}</span>
            </li>
          </ol>
        </>
      )}
      <form className="ag-own-form" onSubmit={submit} data-form="store">
        {field('address', w.storeAddress, address, setAddress)}
        <span className="ag-help">{w.storeAddressHint}</span>
        {byToken ? (
          field('token', words.token, token, setToken, true)
        ) : (
          <>
            {field('clientId', words.clientId, clientId, setClientId)}
            {field('secret', words.secret, secret, setSecret, true)}
          </>
        )}
        {problem !== null && (
          <span className="ag-store-problem" data-problem={problem.action ?? 'field'}>
            <Problem>{problem.words}</Problem>
            {problem.action === 'page' ? (
              pageLink
            ) : problem.action === null ? null : (
              <Button
                size={28}
                variant="quiet"
                data-action={`store-${problem.action}`}
                onClick={() => act(problem.action as StoreAction)}
              >
                {problem.action === 'address'
                  ? w.storeChangeAddress
                  : problem.action === 'again'
                    ? s.tryAgain
                    : s.pasteAgain}
              </Button>
            )}
          </span>
        )}
        <span className="ag-own-actions">
          <Button
            type="submit"
            size={28}
            variant="primary"
            loading={busy}
            data-action="connect-store"
          >
            {s.connect}
          </Button>
          <Button
            size={28}
            variant="quiet"
            data-action={byToken ? 'use-client' : 'use-token'}
            onClick={() => {
              setByToken(!byToken);
              setProblem(null);
              setMissing(null);
            }}
          >
            {byToken ? w.storeUseClient : w.storeUseToken}
          </Button>
        </span>
        <span className="ag-help">{w.keyKept}</span>
      </form>
    </section>
  );
}
