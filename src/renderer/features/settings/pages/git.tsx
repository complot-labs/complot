import { useEffect, useState } from 'react';
import type { WorktreeUsage } from '../../../../shared/git';
import type { CredentialSource, CredentialSourceInfo } from '../../../../shared/hosting';
import { defineStrings } from '../../../../shared/i18n';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import {
  Badge,
  Button,
  IconButton,
  Input,
  Menu,
  MenuItem,
  MiddleTruncate,
  toast,
} from '../../../ui';
import { bytesText } from '../data/format';
import { errorText, useResource } from '../data/resource';
import { gitIdentity, hosting, machine, projects } from '../data/stores';
import { isEmail, maskEmail } from '../data/usage-model';
import { ErrorLine, Value } from './parts';

const strings = defineStrings({
  en: {
    connect: 'Connect',
    disconnect: 'Disconnect',
    sourceGh: 'With the gh command line',
    sourceGit: 'With Git’s saved sign-in',
    sourceToken: 'With a token…',
    token: 'Access token',
    tokenPlaceholder: 'Paste a token',
    cancel: 'Cancel',
    connectFailed: 'Could not connect.',
    needsAttention: 'Sign-in stopped working',
    missingScopes: (scopes: string) => `Missing: ${scopes}`,
    readFailed: 'Could not be read.',
    noGit: 'Git is not installed',
    notSet: 'Not set',
    saveFailed: 'Could not be saved.',
    openFolder: 'Open the folder',
    cleanUp: 'Clean up now',
    cleaned: (count: number) =>
      count === 0
        ? 'Nothing to clean up'
        : count === 1
          ? 'Removed 1 worktree'
          : `Removed ${count} worktrees`,
    usage: (size: string, count: number) =>
      count === 1 ? `${size} in 1 worktree` : `${size} in ${count} worktrees`,
    noWorktrees: 'No worktrees yet',
  },
  es: {
    connect: 'Conectar',
    disconnect: 'Desconectar',
    sourceGh: 'Con la línea de comandos gh',
    sourceGit: 'Con la sesión guardada de Git',
    sourceToken: 'Con un token…',
    token: 'Token de acceso',
    tokenPlaceholder: 'Pega un token',
    cancel: 'Cancelar',
    connectFailed: 'No se pudo conectar.',
    needsAttention: 'La sesión dejó de funcionar',
    missingScopes: (scopes: string) => `Falta: ${scopes}`,
    readFailed: 'No se pudo leer.',
    noGit: 'Git no está instalado',
    notSet: 'Sin definir',
    saveFailed: 'No se pudo guardar.',
    openFolder: 'Abrir la carpeta',
    cleanUp: 'Limpiar ahora',
    cleaned: (count: number) =>
      count === 0
        ? 'No hay nada que limpiar'
        : count === 1
          ? 'Se quitó 1 worktree'
          : `Se quitaron ${count} worktrees`,
    usage: (size: string, count: number) =>
      count === 1 ? `${size} en 1 worktree` : `${size} en ${count} worktrees`,
    noWorktrees: 'Todavía no hay worktrees',
  },
});

interface RowProps {
  readonly labelId: string;
}

/** GitHub: who is connected, or the ways to connect that exist on this computer. */
export function GithubControl({ labelId }: RowProps) {
  const s = useStrings(strings);
  const connection = useResource(hosting);
  const [sources, setSources] = useState<readonly CredentialSourceInfo[]>([]);
  const [asking, setAsking] = useState(false);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const connected = connection.value?.state === 'connected';

  useEffect(() => {
    if (connected) return;
    let alive = true;
    host
      .call('hosting.sources')
      .then((list) => {
        if (alive) setSources(list.filter((source) => source.available));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [connected]);

  const connect = (source: CredentialSource, secret: string | null): void => {
    setBusy(true);
    setFailure(null);
    host
      .call('hosting.connect', { source, token: secret })
      .then(() => {
        setAsking(false);
        setToken('');
        return hosting.refresh();
      })
      .catch((error: unknown) => setFailure(errorText(error)))
      .finally(() => setBusy(false));
  };

  if (connection.value === undefined) {
    return connection.error === null ? null : (
      <ErrorLine
        text={s.readFailed}
        reason={connection.error}
        onRetry={() => void hosting.refresh()}
      />
    );
  }
  if (connection.value.state === 'connected') {
    const { account } = connection.value;
    return (
      <>
        {account.missingScopes.length > 0 && (
          <Badge tone="warn">{s.missingScopes(account.missingScopes.join(', '))}</Badge>
        )}
        <Value>{account.login}</Value>
        <Button
          size={28}
          variant="outline"
          aria-describedby={labelId}
          onClick={() => void host.call('hosting.disconnect').then(() => hosting.refresh())}
        >
          {s.disconnect}
        </Button>
      </>
    );
  }
  if (failure !== null) {
    return <ErrorLine text={s.connectFailed} reason={failure} onRetry={() => setFailure(null)} />;
  }
  if (asking) {
    return (
      <form
        className="settings-inline"
        onSubmit={(event) => {
          event.preventDefault();
          if (token.trim() !== '') connect('token', token.trim());
        }}
      >
        <Input
          size={28}
          type="password"
          autoFocus
          fieldClassName="settings-field"
          aria-label={s.token}
          placeholder={s.tokenPlaceholder}
          value={token}
          onChange={(event) => setToken(event.target.value)}
        />
        <Button
          size={28}
          variant="primary"
          type="submit"
          loading={busy}
          disabled={token.trim() === ''}
        >
          {s.connect}
        </Button>
        <IconButton
          label={s.cancel}
          icon="x"
          size={28}
          onClick={() => {
            setAsking(false);
            setToken('');
          }}
        />
      </form>
    );
  }
  const names: Record<CredentialSource, string> = {
    gh: s.sourceGh,
    git: s.sourceGit,
    token: s.sourceToken,
  };
  return (
    <>
      {connection.value.reason !== 'never' && <Badge tone="warn">{s.needsAttention}</Badge>}
      <Menu
        align="end"
        trigger={
          <Button size={28} variant="outline" iconEnd="chevron-down" loading={busy}>
            {s.connect}
          </Button>
        }
      >
        {sources.map((source) => (
          <MenuItem
            key={source.source}
            onSelect={() => {
              if (source.source === 'token') setAsking(true);
              else connect(source.source, null);
            }}
          >
            {names[source.source]}
          </MenuItem>
        ))}
        {!sources.some((source) => source.source === 'token') && (
          <MenuItem onSelect={() => setAsking(true)}>{names.token}</MenuItem>
        )}
      </Menu>
    </>
  );
}

/** One entry of the global Git config, edited in place. */
function IdentityField({ labelId, field }: RowProps & { readonly field: 'name' | 'email' }) {
  const s = useStrings(strings);
  const identity = useResource(gitIdentity);
  const stored = identity.value?.[field] ?? '';
  const [draft, setDraft] = useState(stored);
  const [shown, setShown] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => setDraft(stored), [stored]);

  if (identity.value === undefined) {
    return identity.error === null ? null : (
      <ErrorLine
        text={s.readFailed}
        reason={identity.error}
        onRetry={() => void gitIdentity.refresh()}
      />
    );
  }
  if (!identity.value.available) return <Value>{s.noGit}</Value>;
  if (failure !== null) {
    return <ErrorLine text={s.saveFailed} reason={failure} onRetry={() => setFailure(null)} />;
  }
  const commit = (): void => {
    const next = draft.trim();
    if (next === stored) {
      setDraft(stored);
      return;
    }
    host
      .call('machine.setGitIdentity', { [field]: next })
      .then((fresh) => gitIdentity.set(fresh))
      .catch((error: unknown) => {
        setDraft(stored);
        setFailure(errorText(error));
      });
  };
  // An address reads `a…@example.com` until the pointer or the focus is on it.
  const masked = field === 'email' && !shown && draft === stored && isEmail(stored);
  return (
    <Input
      size={28}
      aria-labelledby={labelId}
      fieldClassName="settings-field"
      placeholder={s.notSet}
      value={masked ? maskEmail(stored) : draft}
      onChange={(event) => setDraft(event.target.value)}
      onFocus={() => setShown(true)}
      onMouseEnter={() => setShown(true)}
      onMouseLeave={(event) => {
        if (document.activeElement !== event.currentTarget) setShown(false);
      }}
      onBlur={() => {
        setShown(false);
        commit();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit();
      }}
    />
  );
}

export function IdentityNameControl({ labelId }: RowProps) {
  return <IdentityField labelId={labelId} field="name" />;
}

export function IdentityEmailControl({ labelId }: RowProps) {
  return <IdentityField labelId={labelId} field="email" />;
}

/** Where worktrees live, how much room they take, and a way to clear the ones no thread uses. */
export function WorktreesControl({ labelId }: RowProps) {
  const s = useStrings(strings);
  const info = useResource(machine);
  const list = useResource(projects);
  const [usage, setUsage] = useState<{ bytes: number; count: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const repos = (list.value ?? []).filter((project) => project.exists && project.git.isRepository);
  const folders = repos.map((project) => project.path).join('\n');

  const measure = async (paths: readonly string[]): Promise<void> => {
    const results = await Promise.all(
      paths.map((folder) =>
        host.call('git.worktreeUsage', { folder }).catch((): WorktreeUsage | null => null),
      ),
    );
    const known = results.filter((result): result is WorktreeUsage => result !== null);
    // Unknown stays unknown: without one answer there is no number to show.
    setUsage(
      known.length === 0
        ? null
        : {
            bytes: known.reduce((sum, result) => sum + result.totalBytes, 0),
            count: known.reduce((sum, result) => sum + result.worktrees.length, 0),
          },
    );
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: `folders` is the list of repositories, as text
  useEffect(() => {
    if (folders === '') {
      setUsage(null);
      return;
    }
    void measure(folders.split('\n'));
  }, [folders]);

  const cleanUp = (): void => {
    setBusy(true);
    Promise.all(
      repos.map((project) =>
        host
          .call('git.pruneWorktrees', { folder: project.path })
          .then((result) => result.pruned)
          .catch(() => 0),
      ),
    )
      .then((counts) => {
        toast(s.cleaned(counts.reduce((sum, count) => sum + count, 0)));
        return measure(repos.map((project) => project.path));
      })
      .finally(() => setBusy(false));
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: a labelled group of a path and its actions, not a form's fieldset
    <div className="settings-path" role="group" aria-labelledby={labelId}>
      <span className="settings-path-text font-code">
        {info.value === undefined ? '' : <MiddleTruncate text={info.value.worktreesDir} />}
      </span>
      <span className="settings-quiet">
        {usage === null
          ? ''
          : usage.count === 0
            ? s.noWorktrees
            : s.usage(bytesText(usage.bytes), usage.count)}
      </span>
      <span className="settings-inline">
        {repos.length > 0 && (
          <Button size={28} variant="outline" loading={busy} onClick={cleanUp}>
            {s.cleanUp}
          </Button>
        )}
        <IconButton
          label={s.openFolder}
          icon="folder-open"
          size={28}
          tooltipSide="top"
          onClick={() => void host.call('machine.openFolder', { folder: 'worktrees' })}
        />
      </span>
    </div>
  );
}
