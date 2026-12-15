import { type ReactNode, useEffect, useMemo } from 'react';
import { OWN_HOME, maskAddress } from '../../../../shared/accounts';
import type { ProviderStatus, Thread } from '../../../../shared/sessions';
import { ProviderMark } from '../../../assets/marks/ProviderMark';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { createStore, useStore } from '../../../lib/store';
import { List, MiddleTruncate, Row } from '../../../ui';
import { useAccounts, useToolAccounts } from '../../accounts';
import { accountName } from '../../accounts/model';
import { useControls } from '../../code/controls';
import { useThreadItems } from '../../code/items';
import { useCodeData } from '../../code/state';
import { openSubagent, panel, type ThreadContext } from '../../code/workbench';
import { Counts } from '../../ship/Counts';
import { useFolder } from '../../ship/store';
import { type Subagent, subagentsOf } from '../../thread/subagent-model';
import type { DockTabProps } from '../kinds';
import { useSessions } from '../terminal/sessions';
import {
  AGENTS_SHOWN,
  FILES_SHOWN,
  fileLines,
  liveAddresses,
  modelLabel,
  terminalLabel,
  threadTerminals,
} from './model';
import { environmentStrings } from './strings';
import './environment.css';

type Words = (typeof environmentStrings)['en'];

/**
 * The thread's environment as separate, quiet cards: where it runs, what it changed, who works
 * in it, what it keeps running. A card with nothing real to show does not exist. Everything is
 * read live: the counts move while a turn edits files, a sub-agent's state as it works.
 */
export default function EnvironmentTab({ context }: DockTabProps) {
  const data = useCodeData();
  const thread = data.threads.get(context.threadId);
  const provider =
    thread === undefined
      ? undefined
      : data.providers.find((entry) => entry.id === thread.providerId);
  return (
    <div className="env-body">
      <WhereCard context={context} />
      {context.repository && context.cwd !== null && <ChangesCard folder={context.cwd} />}
      {thread !== undefined && <WorkingCard thread={thread} provider={provider} />}
      <RunningCard threadId={context.threadId} />
    </div>
  );
}

function Card({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <section className="env-card" aria-label={label}>
      <List label={label}>{children}</List>
    </section>
  );
}

function Value({ children }: { readonly children: ReactNode }) {
  return <span className="env-value">{children}</span>;
}

// ---------------------------------------------------------------- where

const computer = createStore<string | null>(null);
let askedComputer = false;

/** The computer's own name, asked once per window. */
function useComputerName(): string | null {
  useEffect(() => {
    if (askedComputer) return;
    askedComputer = true;
    host
      .call('machine.info')
      .then((info) => computer.set(info.computer?.trim() || null))
      .catch(() => {
        askedComputer = false;
      });
  }, []);
  return useStore(computer);
}

function WhereCard({ context }: { readonly context: ThreadContext }) {
  const s = useStrings(environmentStrings);
  const data = useCodeData();
  const name = useComputerName();
  const workspace = data.workspaces.get(context.threadId);
  const project =
    context.projectId === null
      ? undefined
      : data.projects.find((entry) => entry.id === context.projectId);
  const status = useFolder(context.repository ? context.cwd : null)?.status ?? null;
  const branch = status?.branch ?? workspace?.branch ?? null;
  const place = project?.name ?? null;
  return (
    <Card label={s.where}>
      <Row icon="laptop" title={<MiddleTruncate text={name ?? s.thisComputer} words />} />
      {place !== null && (
        <Row
          icon="folder"
          title={<MiddleTruncate text={place} words />}
          onClick={() => panel.open({ kind: 'files' })}
        />
      )}
      {branch !== null && (
        <Row
          icon={workspace?.kind === 'worktree' ? 'folder-git' : 'git-branch'}
          title={<MiddleTruncate text={branch} />}
          trailing={workspace?.kind === 'worktree' ? <Value>{s.worktree}</Value> : undefined}
        />
      )}
    </Card>
  );
}

// -------------------------------------------------------------- changes

function ChangesCard({ folder }: { readonly folder: string }) {
  const s = useStrings(environmentStrings);
  const status = useFolder(folder)?.status ?? null;
  if (status === null || status.files.length === 0) return null;
  const count = Math.max(status.totals.files, status.files.length);
  const shown = status.files.slice(0, FILES_SHOWN);
  return (
    <Card label={s.changes}>
      <Row
        icon="file-diff"
        title={s.filesChanged(count)}
        trailing={<Counts added={status.totals.added} removed={status.totals.removed} />}
        onClick={() => panel.open({ kind: 'changes', scope: 'uncommitted' })}
      />
      {shown.map((file) => {
        const lines = fileLines(file);
        return (
          <Row
            key={file.path}
            icon="file"
            title={<MiddleTruncate text={file.path} />}
            trailing={<Counts added={lines.added} removed={lines.removed} />}
            onClick={() => panel.open({ kind: 'changes', scope: 'uncommitted', path: file.path })}
          />
        );
      })}
    </Card>
  );
}

// -------------------------------------------------------------- working

function stateWord(agent: Subagent, s: Words): string {
  switch (agent.state) {
    case 'running':
      return s.agentRunning;
    case 'done':
      return s.agentDone;
    case 'failed':
      return s.agentFailed;
    case 'stopped':
      return s.agentStopped;
  }
}

/** The account the tool works on now, by the name the person gave it, else its address half hidden. */
function useAccountTitle(provider: ProviderStatus | undefined): string | null {
  const accounts = useToolAccounts(provider);
  const { labels } = useAccounts();
  if (provider === undefined) return null;
  if (accounts.length > 0) return accounts.find((account) => account.inUse)?.title ?? null;
  const address = provider.account?.label ?? null;
  const name = accountName(labels, provider.id, OWN_HOME, address);
  return name ?? (address === null ? null : maskAddress(address));
}

function WorkingCard({
  thread,
  provider,
}: {
  readonly thread: Thread;
  readonly provider: ProviderStatus | undefined;
}) {
  const s = useStrings(environmentStrings);
  const controls = useControls(
    thread.providerId,
    thread.controls,
    `${provider?.state ?? ''}:${provider?.version ?? ''}`,
  );
  const model = modelLabel(controls);
  const account = useAccountTitle(provider);
  const items = useThreadItems(thread.id).items;
  const agents = useMemo(() => subagentsOf(items).slice(-AGENTS_SHOWN), [items]);
  if (provider === undefined && account === null && agents.length === 0) return null;
  return (
    <Card label={s.working}>
      {provider !== undefined && (
        <Row
          leading={<ProviderMark id={provider.id} />}
          title={provider.name}
          trailing={model === null ? undefined : <Value>{model}</Value>}
        />
      )}
      {account !== null && <Row icon="circle-user" title={account} />}
      {agents.map((agent) => (
        <Row
          key={agent.id}
          icon="bot"
          title={agent.name}
          trailing={<Value>{stateWord(agent, s)}</Value>}
          onClick={() => openSubagent(thread.id, agent.id)}
        />
      ))}
    </Card>
  );
}

// -------------------------------------------------------------- running

function RunningCard({ threadId }: { readonly threadId: string }) {
  const s = useStrings(environmentStrings);
  const { sessions } = useSessions();
  const terminals = useMemo(() => threadTerminals(sessions, threadId), [sessions, threadId]);
  const addresses = useMemo(() => liveAddresses(terminals), [terminals]);
  if (terminals.length === 0) return null;
  return (
    <Card label={s.running}>
      {terminals.map((info) => (
        <Row
          key={info.id}
          icon="terminal"
          title={<MiddleTruncate text={terminalLabel(info)} words />}
          onClick={() => panel.open({ kind: 'terminal', sessionId: info.id })}
        />
      ))}
      {addresses.map((address) => (
        <Row
          key={address.label}
          icon="globe"
          title={<MiddleTruncate text={address.label} />}
          onClick={() => panel.open({ kind: 'browser', url: address.url })}
        />
      ))}
    </Card>
  );
}
