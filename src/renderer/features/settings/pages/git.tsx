import { useEffect, useState } from 'react';
import type { WorktreeUsage } from '../../../../shared/git';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Badge, Button, IconButton, Input, MiddleTruncate } from '../../../ui';
import { ConnectDialog } from '../../ship/ConnectDialog';
import { bytesText } from '../data/format';
import { errorText, useResource } from '../data/resource';
import { gitIdentity, hosting, machine, projects } from '../data/stores';
import { isEmail, maskEmail } from '../data/usage-model';
import { ErrorLine, Value } from './parts';
import { gitPageStrings as strings } from './strings';

interface RowProps {
  readonly labelId: string;
}

/** GitHub: who is connected, or the one press that connects (the same dialog as everywhere). */
export function GithubControl({ labelId }: RowProps) {
  const s = useStrings(strings);
  const connection = useResource(hosting);
  const [connecting, setConnecting] = useState(false);

  if (connection.value === undefined) {
    return connection.error === null ? null : (
      <ErrorLine text={s.readFailed} reason={connection.error} onRetry={() => hosting.refresh()} />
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
          onClick={() => host.call('hosting.disconnect').then(() => hosting.refresh())}
        >
          {s.disconnect}
        </Button>
      </>
    );
  }
  return (
    <>
      {connection.value.reason !== 'never' && <Badge tone="warn">{s.needsAttention}</Badge>}
      <Button
        size={28}
        variant="outline"
        aria-describedby={labelId}
        onClick={() => setConnecting(true)}
      >
        {s.connect}
      </Button>
      <ConnectDialog
        open={connecting}
        onOpenChange={setConnecting}
        onConnected={() => void hosting.refresh()}
      />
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
        onRetry={() => gitIdentity.refresh()}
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
  // What "Clean up" did, said under the path: Settings is a dialog, and a toast never draws over one.
  const [cleaned, setCleaned] = useState<number | null>(null);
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
        setCleaned(counts.reduce((sum, count) => sum + count, 0));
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
      <span className="settings-quiet" role="status">
        {[
          cleaned === null ? null : s.cleaned(cleaned),
          usage === null
            ? null
            : usage.count === 0
              ? cleaned === null
                ? s.noWorktrees
                : null
              : s.usage(bytesText(usage.bytes), usage.count),
        ]
          .filter((part) => part !== null)
          .join(' · ')}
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
