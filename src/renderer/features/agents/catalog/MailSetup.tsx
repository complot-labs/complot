/**
 * A mailbox, through the app's own mail connector: three steps (turn on
 * 2-step verification, then create an app password, each with a link that
 * opens the service's own page in the system browser), then the address and
 * the app password. What is typed goes to the host once; the host signs in
 * with it first, seals the app password, and never shows it again, and the
 * form forgets it as soon as it was taken. A refusal is said in one line
 * with its one action.
 */
import { type FormEvent, useId, useRef, useState } from 'react';
import type { AppMailResult, ConnectedApp } from '../../../../shared/agents';
import type { CatalogApp } from '../../../../shared/app-catalog';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { Input } from '../../../ui/Input';
import { messageOf } from '../actions';
import { entryStrings } from './entries/strings';
import { type MailAction, mailAddressOf, mailFailureWords } from './listing';
import { Problem } from './parts';
import { appsStrings } from './strings';

type Field = 'address' | 'password';

const ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function MailSetup({
  entry,
  app = null,
  onConnected,
}: {
  readonly entry: CatalogApp;
  /** The mailbox connected before, when it is given a new app password: the form alone. */
  readonly app?: ConnectedApp | null;
  readonly onConnected?: (app: ConnectedApp) => void;
}) {
  const s = useStrings(appsStrings);
  const w = useStrings(entryStrings);
  const ids = useId();
  const mail = entry.mail;
  const [address, setAddress] = useState(app === null ? '' : (mailAddressOf(app) ?? ''));
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState<Field | null>(null);
  const [problem, setProblem] = useState<{
    readonly words: string;
    readonly action: MailAction | null;
  } | null>(null);
  const fields = {
    address: useRef<HTMLInputElement>(null),
    password: useRef<HTMLInputElement>(null),
  };
  const focus = (field: Field): void => {
    const input = fields[field].current;
    input?.focus();
    input?.select();
  };

  const send = (): void => {
    const lacking: Field | null = !ADDRESS.test(address.trim())
      ? 'address'
      : password.trim() === ''
        ? 'password'
        : null;
    setMissing(lacking);
    if (lacking !== null) {
      setProblem({
        words: lacking === 'address' ? w.mailAddressWrong(entry.name) : w.mailPasswordMissing,
        action: null,
      });
      focus(lacking);
      return;
    }
    setBusy(true);
    setProblem(null);
    const target = app === null ? { service: entry.id } : { id: app.id };
    host
      .call('agents.connectMail', { ...target, address: address.trim(), password })
      .then((result: AppMailResult) => {
        if (result.failed !== null) {
          const said = mailFailureWords(result.failed, entry, w);
          // A refused app password is pasted again, not corrected: the field starts empty.
          if (said.action === 'password') setPassword('');
          setProblem(said);
          return;
        }
        setPassword('');
        if (result.app !== null) onConnected?.(result.app);
      })
      .catch((error: unknown) => setProblem({ words: messageOf(error), action: null }))
      .finally(() => setBusy(false));
  };
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    send();
  };

  const act = (action: MailAction): void => {
    setProblem(null);
    if (action === 'again') send();
    else focus(action);
  };

  const link = (href: string | undefined, words: string, action: string) => (
    <a className="ag-link" href={href} target="_blank" rel="noreferrer" data-action={action}>
      {words}
    </a>
  );

  const field = (
    name: Field,
    label: string,
    value: string,
    set: (value: string) => void,
    secret = false,
  ) => (
    <>
      <label className="ag-field-label" htmlFor={`${ids}${name}`}>
        {label}
      </label>
      <Input
        ref={fields[name]}
        id={`${ids}${name}`}
        size={28}
        type={secret ? 'password' : 'text'}
        autoComplete="off"
        spellCheck={false}
        invalid={missing === name}
        data-field={name}
        {...(secret ? {} : { inputMode: 'email' as const })}
        value={value}
        onChange={(event) => set(event.currentTarget.value)}
      />
    </>
  );

  return (
    <section className="ag-own" data-mail={entry.id} aria-label={w.ownSteps}>
      {app === null && (
        <>
          <h4 className="ag-page-label">{w.ownSteps}</h4>
          <ol className="ag-steps">
            <li>
              <span>{w.mailStep1(mail?.maker ?? entry.name)}</span>
              {link(mail?.twoStep, w.mailOpenTwoStep, 'open-two-step')}
            </li>
            <li>
              <span>{w.mailStep2(mail?.maker ?? entry.name)}</span>
              {link(mail?.appPasswords, w.mailOpenPasswords, 'open-app-passwords')}
            </li>
            <li>
              <span>{w.mailStep3(entry.name)}</span>
            </li>
          </ol>
        </>
      )}
      <form className="ag-own-form" onSubmit={submit} data-form="mail">
        {field('address', w.mailAddress(entry.name), address, setAddress)}
        {field('password', w.mailPassword, password, setPassword, true)}
        {app !== null && link(mail?.appPasswords, w.mailOpenPasswords, 'open-app-passwords')}
        {problem !== null && (
          <span className="ag-store-problem" data-problem={problem.action ?? 'field'}>
            <Problem>{problem.words}</Problem>
            {problem.action !== null && (
              <Button
                size={28}
                variant="quiet"
                data-action={`mail-${problem.action}`}
                onClick={() => act(problem.action as MailAction)}
              >
                {problem.action === 'address'
                  ? w.storeChangeAddress
                  : problem.action === 'password'
                    ? s.pasteAgain
                    : s.tryAgain}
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
            data-action="connect-mail"
          >
            {s.connect}
          </Button>
        </span>
        <span className="ag-help">{w.keyKept}</span>
      </form>
    </section>
  );
}
