/**
 * Signing in to a tool from where the app says it is not signed in: one action, Sign in, that
 * runs the tool's own sign-in command in the background, with no terminal; then, under the row,
 * one block that shows what the tool needs, as it asks for it. The page it names, to open here
 * or copy; the code it prints, to copy; its question, with its own choices; Cancel stops it.
 * Once the tool, asked again, says someone is in, the block leaves and the row says who.
 *
 * A tool whose sign-in the app cannot answer (OpenCode asks which provider and its key) keeps a
 * way that works: Sign in shows its command, to run in a terminal the app opens.
 */
import { type FormEvent, type ReactNode, useState } from 'react';
import { OWN_HOME, type SignIn, type SignInWay } from '../../../shared/accounts';
import type { ProviderStatus } from '../../../shared/sessions';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import {
  Button,
  type ButtonSize,
  Collapsible,
  CopyButton,
  Icon,
  IconButton,
  Input,
  Spinner,
} from '../../ui';
import { failureLine, offersTerminal, wayOf } from './model';
import {
  answer,
  cancelSignIn,
  closeTerminalWay,
  dismissSignIn,
  openPage,
  openTerminalWay,
  signIn,
  useAccounts,
  useSignIn,
  useTerminalWay,
} from './store';
import { accountsStrings } from './strings';
import './accounts.css';

/** Every action in the block has one shape and one height, as in a tool's card. */
const ACTION = 24;

export function useSignInWay(providerId: string): SignInWay | null {
  return wayOf(useAccounts().ways, providerId);
}

/**
 * Sign in, for a tool that is signed out and has a way to sign in. Nothing while the block under
 * the row shows a sign-in: it holds the one action (Cancel, Try again).
 */
export function SignInButton({
  provider,
  size = ACTION,
  variant = 'outline',
}: {
  readonly provider: ProviderStatus;
  readonly size?: ButtonSize;
  readonly variant?: 'outline' | 'primary';
}) {
  const s = useStrings(accountsStrings);
  const way = useSignInWay(provider.id);
  const current = useSignIn(provider.id);
  const terminal = useTerminalWay(provider.id);
  const [starting, setStarting] = useState(false);
  if (way === null || provider.state !== 'signedOut') return null;
  // Under way, failed or shown as a command: the block under the row holds the one action.
  if (current !== null || terminal) return null;
  return (
    <Button
      size={size}
      variant={variant}
      loading={starting}
      data-sign-in={provider.id}
      onClick={() => {
        if (way.kind === 'terminal') {
          openTerminalWay(provider.id);
          return;
        }
        setStarting(true);
        void signIn(provider.id)
          .catch(() => openTerminalWay(provider.id))
          .finally(() => setStarting(false));
      }}
    >
      {s.signIn}
    </Button>
  );
}

/** The command to run by hand, to copy, with a terminal to run it in. */
function TerminalCommand({ command }: { readonly command: string }) {
  const s = useStrings(accountsStrings);
  return (
    <>
      <span className="acc-step">
        <span className="acc-step-label">{s.inTerminal}</span>
        <code className="acc-command">{command}</code>
        <CopyButton text={command} label={s.copyCommand} size={ACTION} tooltipSide="top" />
      </span>
      <div className="acc-actions">
        <Button
          size={ACTION}
          variant="outline"
          icon="square-terminal"
          onClick={() => host.call('onboarding.openTerminal').catch(() => undefined)}
        >
          {s.openTerminal}
        </Button>
      </div>
    </>
  );
}

/** Where the block stands: under a row of a card (Settings), or inline (the welcome, the composer). */
type Place = 'card' | 'inline';

function Block({
  provider,
  place,
  phase,
  glyph,
  tone,
  line,
  end,
  children,
}: {
  readonly provider: ProviderStatus;
  readonly place: Place;
  readonly phase: string;
  readonly glyph: ReactNode;
  readonly tone?: 'bad';
  readonly line: ReactNode;
  readonly end?: ReactNode;
  readonly children?: ReactNode;
}) {
  const s = useStrings(accountsStrings);
  return (
    <section
      className={place === 'card' ? 'settings-block acc-block' : 'acc-block'}
      data-place={place}
      aria-label={s.block(provider.name)}
      data-sign-in-phase={phase}
      data-sign-in-block={provider.id}
    >
      <span className="acc-glyph" data-tone={tone}>
        {glyph}
      </span>
      <div className="acc-line">
        <span className="acc-text" role="status">
          {line}
        </span>
        {end !== undefined && <span className="acc-end">{end}</span>}
      </div>
      {children}
    </section>
  );
}

function CancelButton({
  providerId,
  homeId = OWN_HOME,
}: {
  readonly providerId: string;
  readonly homeId?: string;
}) {
  const s = useStrings(accountsStrings);
  return (
    <Button size={ACTION} variant="outline" onClick={() => cancelSignIn(providerId, homeId)}>
      {s.cancel}
    </Button>
  );
}

/** The page the tool named, to open or copy, and the code it printed, to copy. */
function Shown({
  provider,
  signIn: current,
}: {
  readonly provider: ProviderStatus;
  readonly signIn: SignIn;
}) {
  const s = useStrings(accountsStrings);
  return (
    <>
      {current.url !== null && (
        <span className="acc-step">
          <span className="acc-link" data-sign-in-page="">
            {current.url}
          </span>
          <Button
            size={ACTION}
            variant="outline"
            icon="external-link"
            onClick={() => openPage(provider.id, current.homeId ?? OWN_HOME)}
          >
            {s.openPage}
          </Button>
          <CopyButton text={current.url} label={s.copyLink} size={ACTION} tooltipSide="top" />
        </span>
      )}
      {current.code !== null && (
        <span className="acc-step">
          <span className="acc-step-label">{s.code}</span>
          <code className="acc-code" data-sign-in-code="">
            {current.code}
          </code>
          <CopyButton text={current.code} label={s.copyCode} size={ACTION} tooltipSide="top" />
        </span>
      )}
    </>
  );
}

/**
 * The tool's question, in its words, with its own choices or a field for the answer; the page
 * and the code it showed before asking stay above it (the code to paste comes from that page).
 */
function Question({
  provider,
  place,
  signIn: current,
  question,
}: {
  readonly provider: ProviderStatus;
  readonly place: Place;
  readonly signIn: SignIn;
  readonly question: NonNullable<SignIn['question']>;
}) {
  const s = useStrings(accountsStrings);
  const [text, setText] = useState('');
  const home = current.homeId ?? OWN_HOME;
  const send = (event: FormEvent): void => {
    event.preventDefault();
    answer(provider.id, text, home);
    setText('');
  };
  return (
    <Block
      provider={provider}
      place={place}
      phase="question"
      glyph={<Icon name="circle-help" size={14} />}
      line={question.text}
      end={<CancelButton providerId={provider.id} homeId={home} />}
    >
      <Shown provider={provider} signIn={current} />
      {question.choices.length > 0 ? (
        <div className="acc-actions" data-sign-in-choices="">
          {question.choices.map((choice, index) => (
            <Button
              key={`${choice.answer}\u0000${choice.label}`}
              size={ACTION}
              variant="outline"
              autoFocus={index === 0}
              onClick={() => answer(provider.id, choice.answer, home)}
            >
              {choice.label}
            </Button>
          ))}
        </div>
      ) : question.enter ? (
        <div className="acc-actions">
          <Button
            size={ACTION}
            variant="outline"
            autoFocus
            onClick={() => answer(provider.id, '', home)}
          >
            {s.continue}
          </Button>
        </div>
      ) : (
        <form className="acc-answer" onSubmit={send}>
          <Input
            autoFocus
            size={28}
            type={question.secret ? 'password' : 'text'}
            value={text}
            aria-label={s.answer}
            placeholder={s.answer}
            autoComplete="off"
            spellCheck={false}
            fieldClassName="acc-answer-field"
            onChange={(event) => setText(event.currentTarget.value)}
          />
          <Button size={ACTION} variant="outline" type="submit" disabled={text === ''}>
            {s.send}
          </Button>
        </form>
      )}
    </Block>
  );
}

/** Behind Details: the tool's command, its last lines (addresses half hidden), its exit code. */
function Details({ signIn, command }: { readonly signIn: SignIn; readonly command: string }) {
  const s = useStrings(accountsStrings);
  return (
    <Collapsible className="acc-details" title={s.details}>
      <div className="acc-details-body">
        <span className="acc-full-command">{command}</span>
        {signIn.detail !== null && <pre className="acc-output">{signIn.detail}</pre>}
        {signIn.exitCode !== null && (
          <span className="acc-exit">{s.exitCode(signIn.exitCode)}</span>
        )}
      </div>
    </Collapsible>
  );
}

/**
 * Under the row of a tool being signed in to: one block that changes as the sign-in goes.
 * Nothing when there is no sign-in and the terminal way was not asked for.
 */
export function SignInFlow({
  provider,
  place = 'card',
  homeId = OWN_HOME,
}: {
  readonly provider: ProviderStatus;
  readonly place?: Place;
  /** An added account's sign-in, in the home the app made for it; the tool's own otherwise. */
  readonly homeId?: string;
}) {
  const s = useStrings(accountsStrings);
  const current = useSignIn(provider.id, homeId);
  const way = useSignInWay(provider.id);
  const terminal = useTerminalWay(provider.id) && homeId === OWN_HOME;
  const command = way?.command ?? '';

  if (current === null) {
    if (!terminal || way === null) return null;
    return (
      <Block
        provider={provider}
        place={place}
        phase="terminal"
        glyph={<Icon name="square-terminal" size={14} />}
        line={
          way.why === 'providers' ? s.providers(provider.name) : s.failedTerminal(provider.name)
        }
        end={
          <IconButton
            icon="x"
            size={ACTION}
            label={s.close}
            tooltipSide="top"
            onClick={() => closeTerminalWay(provider.id)}
          />
        }
      >
        <TerminalCommand command={way.command} />
      </Block>
    );
  }

  switch (current.phase) {
    case 'starting':
    case 'checking':
      return (
        <Block
          provider={provider}
          place={place}
          phase={current.phase}
          glyph={<Spinner size={14} />}
          line={current.phase === 'starting' ? s.starting : s.checking}
          {...(current.phase === 'starting'
            ? { end: <CancelButton providerId={provider.id} homeId={homeId} /> }
            : {})}
        />
      );
    case 'question':
      return current.question === null ? null : (
        <Question provider={provider} place={place} signIn={current} question={current.question} />
      );
    case 'waiting':
      return (
        <Block
          provider={provider}
          place={place}
          phase="waiting"
          glyph={<Spinner size={14} />}
          line={current.url === null ? s.waiting(provider.name) : s.browser}
          end={<CancelButton providerId={provider.id} homeId={homeId} />}
        >
          <Shown provider={provider} signIn={current} />
        </Block>
      );
    case 'failed':
      return (
        <Block
          provider={provider}
          place={place}
          phase="failed"
          glyph={<Icon name="triangle-alert" size={14} />}
          tone="bad"
          line={failureLine(current, provider.name, command, s)}
          end={
            <IconButton
              icon="x"
              size={ACTION}
              label={s.close}
              tooltipSide="top"
              onClick={() => dismissSignIn(provider.id, homeId)}
            />
          }
        >
          {offersTerminal(current) && command !== '' && <TerminalCommand command={command} />}
          {!offersTerminal(current) && (
            <div className="acc-actions">
              <Button
                size={ACTION}
                variant="outline"
                onClick={() => void signIn(provider.id, homeId).catch(() => undefined)}
              >
                {s.retry}
              </Button>
            </div>
          )}
          <Details signIn={current} command={command} />
        </Block>
      );
  }
}

/**
 * Where a conversation says a tool is not signed in: Sign in, when the app can sign in to it;
 * otherwise what was there (`children`, the way to Settings). Under it, the sign-in as it goes.
 */
export function SignInOr({
  provider,
  children,
}: {
  readonly provider: ProviderStatus | null;
  readonly children: ReactNode;
}) {
  const way = useSignInWay(provider?.id ?? '');
  if (provider === null || provider.state !== 'signedOut' || way === null) return children;
  return <SignInButton provider={provider} size={28} />;
}

/** The sign-in under way, inside the composer's card, under its line. */
export function ComposerSignIn({ provider }: { readonly provider: ProviderStatus | null }) {
  if (provider === null || provider.state !== 'signedOut') return null;
  return (
    <div className="acc-composer">
      <SignInFlow provider={provider} place="inline" />
    </div>
  );
}
