import './ship.css';
import { useEffect, useRef, useState } from 'react';
import type {
  ConnectWith,
  CredentialSource,
  CredentialSourceInfo,
  HostingAccount,
} from '../../../shared/hosting';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { Badge, Button, Dialog, Icon, Input, Spinner, Tooltip } from '../../ui';
import { setConnection, useConnection } from './connection';
import { shipStrings } from './strings';

export interface ConnectDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /**
   * Called once a connection is made. When given, the dialog closes itself
   * then, so what the person was doing carries on.
   */
  readonly onConnected?: (account: HostingAccount) => void;
}

const TOKEN_PAGE =
  'https://github.com/settings/tokens/new?scopes=repo,workflow&description=Complot';
/** The host waits five minutes for a sign-in in the browser; the call, a little longer. */
const BROWSER_MS = 5 * 60_000 + 30_000;

function codeOf(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : 'unknown';
}

/** The ways this computer has, as last read: the dialog opens on what it will show. */
let known: readonly CredentialSourceInfo[] | null = null;

/** Git's or the `gh` command line's sign-in can be asked for: one press may be enough. */
const oneWay = (sources: readonly CredentialSourceInfo[] | null): boolean =>
  sources === null || sources.some((item) => item.source !== 'token' && item.available);

/**
 * Connects GitHub where it is needed. One press does it wherever it can: with
 * the sign-in this computer already has (Git's, or the `gh` command line's),
 * else by signing in in the browser, which Git's own credential manager opens.
 * A token pasted here is the other way, behind its own words; on a computer
 * with neither it is the only one, and stands alone. A way that does not exist
 * here is not drawn.
 */
export function ConnectDialog({ open, onOpenChange, onConnected }: ConnectDialogProps) {
  const s = useStrings(shipStrings);
  const connection = useConnection();
  const [sources, setSources] = useState(known);
  const [busy, setBusy] = useState<ConnectWith | 'disconnect' | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [pasting, setPasting] = useState(false);
  const [token, setToken] = useState('');
  const tokenField = useRef<HTMLInputElement>(null);
  const signIn = useRef<HTMLButtonElement>(null);
  /** Each opening is a try of its own: an answer that arrives after it closed is not for it. */
  const opening = useRef(0);

  useEffect(() => {
    if (!open) return;
    setFailure(null);
    setToken('');
    setPasting(false);
    setBusy(null);
    opening.current++;
    let live = true;
    void host
      .call('hosting.sources')
      .then((list) => {
        known = list;
        if (live) setSources(list);
      })
      .catch(() => undefined);
    return () => {
      live = false;
      opening.current++;
      // A sign-in still open in the browser is not waited for once the dialog is gone.
      void host.call('hosting.cancelConnect').catch(() => undefined);
    };
  }, [open]);

  const account = connection?.state === 'connected' ? connection.account : null;
  const byToken = pasting || !oneWay(sources);
  useEffect(() => {
    if (open && byToken && account === null) tokenField.current?.focus();
  }, [open, byToken, account]);

  const failed = (error: unknown): void => {
    const code = codeOf(error);
    if (code === 'hosting.cancelled') return;
    setFailure(
      code === 'hosting.auth_failed' || code === 'hosting.forbidden'
        ? s.connectRefused
        : code === 'hosting.source_unavailable'
          ? s.connectNothing
          : code === 'hosting.storage_unavailable'
            ? s.connectNoStore
            : code === 'hosting.network'
              ? s.failNetwork
              : s.connectFailed,
    );
  };

  const connect = async (source: ConnectWith, value: string | null): Promise<void> => {
    if (busy !== null) return;
    const mine = opening.current;
    const here = (): boolean => mine === opening.current;
    const ask = (way: ConnectWith): Promise<HostingAccount> => {
      setBusy(way);
      return host.call(
        'hosting.connect',
        { source: way, token: value },
        { timeoutMs: way === 'browser' ? BROWSER_MS : 60_000 },
      );
    };
    setFailure(null);
    try {
      const next = await ask(source).catch((error: unknown) => {
        const { data } = (error ?? {}) as { data?: { browser?: unknown } | null };
        // Nothing here is signed in: the same press goes on in the browser.
        if (source !== 'computer' || data?.browser !== true || !here()) throw error;
        return ask('browser');
      });
      setConnection({ state: 'connected', account: next });
      if (!here()) return;
      setToken('');
      if (onConnected !== undefined) {
        onOpenChange(false);
        onConnected(next);
      }
    } catch (error) {
      if (!here()) return;
      failed(error);
      // What this computer has did not do it: the other way is the next step.
      if (source === 'computer' && codeOf(error) === 'hosting.source_unavailable') {
        setPasting(true);
      }
    } finally {
      if (here()) setBusy(null);
    }
  };

  const disconnect = (): void => {
    if (busy !== null) return;
    setBusy('disconnect');
    host
      .call('hosting.disconnect')
      .then(() => setConnection({ state: 'notConnected', reason: 'never', source: null }))
      .catch(() => setFailure(s.couldNot))
      .finally(() => setBusy(null));
  };

  const via: Record<CredentialSource, string> = { gh: s.viaGh, git: s.viaGit, token: s.viaToken };
  const why =
    connection?.state === 'notConnected'
      ? connection.reason === 'invalid'
        ? s.reasonInvalid
        : connection.reason === 'sourceGone'
          ? s.reasonSourceGone
          : null
      : null;

  const said =
    failure !== null ? (
      <p className="ship-badline" role="alert">
        <Icon name="circle-alert" size={14} />
        {failure}
      </p>
    ) : busy === 'browser' ? (
      <p className="ship-waitline" role="status" data-ship="in-browser">
        <Spinner size={14} />
        {s.inBrowser}
      </p>
    ) : why !== null && account === null ? (
      <p className="ship-warnline">
        <Icon name="triangle-alert" size={14} />
        {why}
      </p>
    ) : null;

  const close = (
    <Button variant="quiet" onClick={() => onOpenChange(false)}>
      {account === null ? s.cancel : s.done}
    </Button>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={s.connectTitle}
      description={account === null ? s.connectWhy : undefined}
      initialFocus={account !== null ? undefined : byToken ? tokenField : signIn}
      actions={
        account !== null || busy === 'browser' ? (
          // The sign-in goes on in the browser: here there is only the way out.
          close
        ) : byToken ? (
          <>
            {oneWay(sources) && (
              <Button
                variant="quiet"
                className="ship-other-way"
                disabled={busy !== null}
                onClick={() => {
                  setPasting(false);
                  setFailure(null);
                }}
              >
                {s.back}
              </Button>
            )}
            {close}
            <Button
              type="submit"
              form="ship-token-form"
              variant="primary"
              loading={busy === 'token'}
              disabled={token.trim() === ''}
              data-ship="connect-token"
            >
              {s.connect}
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="quiet"
              className="ship-other-way"
              disabled={busy !== null}
              data-ship="use-token"
              onClick={() => {
                setPasting(true);
                setFailure(null);
              }}
            >
              {s.useToken}
            </Button>
            {close}
            <Tooltip label={s.signInHow}>
              <Button
                ref={signIn}
                variant="primary"
                loading={busy === 'computer'}
                data-ship="sign-in"
                onClick={() => void connect('computer', null)}
              >
                {s.signIn}
              </Button>
            </Tooltip>
          </>
        )
      }
    >
      {account !== null ? (
        <>
          <div className="ship-account" data-ship="account">
            <Icon name="circle-check" className="ship-ok" />
            <span className="ship-source-text">
              <span>{s.connectedAs(account.login)}</span>
              <span className="ship-source-why">{via[account.source]}</span>
            </span>
            {account.missingScopes.length > 0 && (
              <Badge tone="warn">{s.missingScopes(account.missingScopes.join(', '))}</Badge>
            )}
            <Button
              variant="outline"
              size={28}
              loading={busy === 'disconnect'}
              onClick={disconnect}
            >
              {s.disconnect}
            </Button>
          </div>
          {said}
        </>
      ) : byToken ? (
        <form
          id="ship-token-form"
          className="ship-token"
          onSubmit={(event) => {
            event.preventDefault();
            if (token.trim() !== '') void connect('token', token.trim());
          }}
        >
          <Input
            id="ship-token"
            ref={tokenField}
            size={32}
            type="password"
            autoComplete="off"
            spellCheck={false}
            aria-label={s.tokenField}
            aria-describedby="ship-token-scopes"
            placeholder={s.tokenField}
            fieldClassName="ship-token-field"
            value={token}
            onChange={(event) => setToken(event.target.value)}
          />
          <span className="ship-token-help" id="ship-token-scopes">
            {s.tokenScopes}
            {' · '}
            <a href={TOKEN_PAGE} target="_blank" rel="noreferrer">
              {s.createToken}
            </a>
          </span>
          {said}
        </form>
      ) : (
        (said ?? undefined)
      )}
    </Dialog>
  );
}
