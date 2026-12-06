import { useEffect, useRef, useState } from 'react';
import type {
  CredentialSource,
  CredentialSourceInfo,
  HostingAccount,
} from '../../../shared/hosting';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { Badge, Button, Dialog, Icon, Input } from '../../ui';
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

function codeOf(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : 'unknown';
}

/**
 * Connects GitHub where it is needed. The sources come in the order the
 * person is most likely to have them: the `gh` command line, the sign-in Git
 * already keeps for github.com, or a token pasted here. A source that cannot
 * be used on this computer says why and offers nothing to press.
 */
export function ConnectDialog({ open, onOpenChange, onConnected }: ConnectDialogProps) {
  const s = useStrings(shipStrings);
  const connection = useConnection();
  const [sources, setSources] = useState<readonly CredentialSourceInfo[] | null>(null);
  const [busy, setBusy] = useState<CredentialSource | 'disconnect' | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [token, setToken] = useState('');
  const tokenField = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setFailure(null);
    setToken('');
    let live = true;
    void host
      .call('hosting.sources')
      .then((list) => {
        if (live) setSources(list);
      })
      .catch(() => {
        if (live) setSources([{ source: 'token', available: true, reason: null }]);
      });
    return () => {
      live = false;
    };
  }, [open]);

  const connect = (source: CredentialSource, value: string | null): void => {
    if (busy !== null) return;
    setBusy(source);
    setFailure(null);
    host
      .call('hosting.connect', { source, token: value }, { timeoutMs: 60_000 })
      .then((account) => {
        setToken('');
        setConnection({ state: 'connected', account });
        if (onConnected !== undefined) {
          onOpenChange(false);
          onConnected(account);
        }
      })
      .catch((error: unknown) => {
        const code = codeOf(error);
        setFailure(
          code === 'hosting.auth_failed' || code === 'hosting.forbidden'
            ? s.connectRefused
            : code === 'hosting.source_unavailable'
              ? s.connectUnavailable
              : code === 'hosting.storage_unavailable'
                ? s.connectNoStore
                : code === 'hosting.network'
                  ? s.failNetwork
                  : s.connectFailed,
        );
      })
      .finally(() => setBusy(null));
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

  const info = (source: CredentialSource): CredentialSourceInfo | null =>
    sources?.find((item) => item.source === source) ?? null;
  const via: Record<CredentialSource, string> = { gh: s.viaGh, git: s.viaGit, token: s.viaToken };

  const account = connection?.state === 'connected' ? connection.account : null;
  const why =
    connection?.state === 'notConnected'
      ? connection.reason === 'invalid'
        ? s.reasonInvalid
        : connection.reason === 'sourceGone'
          ? s.reasonSourceGone
          : null
      : null;

  const sourceRow = (source: 'gh' | 'git', label: string) => {
    const item = info(source);
    if (item === null) return null;
    return (
      <li className="ship-source" data-off={item.available ? undefined : ''}>
        <span className="ship-source-text">
          <span>{label}</span>
          {/* Why it is not offered, in the app's words: the host's reason is English. */}
          {!item.available && (
            <span className="ship-source-why">{source === 'gh' ? s.ghMissing : s.gitMissing}</span>
          )}
        </span>
        {item.available && (
          <Button
            variant="outline"
            size={28}
            loading={busy === source}
            disabled={busy !== null && busy !== source}
            data-ship-source={source}
            onClick={() => connect(source, null)}
          >
            {s.use}
          </Button>
        )}
      </li>
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={s.connectTitle}
      description={account === null ? s.connectWhy : undefined}
      size="md"
      initialFocus={account === null ? tokenField : undefined}
      actions={
        <Button variant="quiet" onClick={() => onOpenChange(false)}>
          {account === null ? s.cancel : s.done}
        </Button>
      }
    >
      {account !== null ? (
        <div className="ship-account" data-ship="account">
          <Icon name="circle-check" className="ship-ok" />
          <span className="ship-source-text">
            <span>{s.connectedAs(account.login)}</span>
            <span className="ship-source-why">{via[account.source]}</span>
          </span>
          {account.missingScopes.length > 0 && (
            <Badge tone="warn">{s.missingScopes(account.missingScopes.join(', '))}</Badge>
          )}
          <Button variant="outline" size={28} loading={busy === 'disconnect'} onClick={disconnect}>
            {s.disconnect}
          </Button>
        </div>
      ) : (
        <>
          {why !== null && (
            <p className="ship-warnline">
              <Icon name="triangle-alert" size={14} />
              {why}
            </p>
          )}
          <ul className="ship-sources">
            {sourceRow('gh', s.sourceGh)}
            {sourceRow('git', s.sourceGit)}
            <li className="ship-source ship-source-token">
              <form
                className="ship-token"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (token.trim() !== '') connect('token', token.trim());
                }}
              >
                <label className="ship-source-text" htmlFor="ship-token">
                  {s.sourceToken}
                </label>
                <span className="ship-token-row">
                  <Input
                    id="ship-token"
                    ref={tokenField}
                    size={28}
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    aria-label={s.tokenField}
                    aria-describedby="ship-token-scopes"
                    fieldClassName="ship-token-field"
                    value={token}
                    onChange={(event) => setToken(event.target.value)}
                  />
                  <Button
                    type="submit"
                    variant="primary"
                    size={28}
                    loading={busy === 'token'}
                    disabled={token.trim() === '' || (busy !== null && busy !== 'token')}
                  >
                    {s.connect}
                  </Button>
                </span>
                <span className="ship-token-help" id="ship-token-scopes">
                  {s.tokenScopes}
                  {' · '}
                  <a href={TOKEN_PAGE} target="_blank" rel="noreferrer">
                    {s.createToken}
                  </a>
                </span>
              </form>
            </li>
          </ul>
        </>
      )}
      {failure !== null && (
        <p className="ship-badline" role="alert">
          <Icon name="circle-alert" size={14} />
          {failure}
        </p>
      )}
    </Dialog>
  );
}
