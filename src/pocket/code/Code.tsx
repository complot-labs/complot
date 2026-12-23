import { type ReactNode, useMemo, useState } from 'react';
import { activityOf, attentionOf, groupThreads } from '../../renderer/features/code/derive';
import { useCodeData } from '../../renderer/features/code/state';
import { codeStrings } from '../../renderer/features/code/strings';
import { groupTerminals } from '../../renderer/features/desk/model';
import { useDeskData } from '../../renderer/features/desk/state';
import { useStrings } from '../../renderer/lib/i18n';
import { createStore, useStore } from '../../renderer/lib/store';
import { Icon } from '../../renderer/ui/Icon';
import type { DeskTerminal } from '../../shared/desk';
import type { Thread } from '../../shared/sessions';
import { open } from '../nav';
import { threadName } from '../now/Now';
import { Entry, Mark, type SignState } from '../parts/bits';
import { pocketStrings } from '../strings';

type View = 'chat' | 'terminals';
const view = createStore<View>('chat');

/** Rows of a project shown before the rest is asked for. */
const FEW = 6;

export function Code() {
  const s = useStrings(pocketStrings);
  const now = useStore(view);
  return (
    <>
      <div className="pk-seg" role="tablist" aria-label={s.view}>
        <i data-at={now} />
        {(['chat', 'terminals'] as const).map((name) => (
          <button
            type="button"
            key={name}
            role="tab"
            aria-selected={now === name}
            onClick={() => view.set(name)}
          >
            {s[name]}
          </button>
        ))}
      </div>
      {now === 'chat' ? <Threads /> : <Terminals />}
    </>
  );
}

function Threads() {
  const s = useStrings(pocketStrings);
  const data = useCodeData();
  const { groups, loose } = useMemo(() => groupThreads(data, false), [data]);
  const any = groups.some((group) => group.threads.length > 0) || loose.length > 0;
  if (data.ready && !any) return <p className="pk-none">{s.noThreads}</p>;
  const row = (thread: Thread): ReactNode => <ThreadRow key={thread.id} thread={thread} />;
  return (
    <>
      {groups.map(({ project, threads }) => (
        <Group key={project.id} name={project.name} of={threads} row={row} />
      ))}
      <Group name={s.withoutProject} of={loose} row={row} />
    </>
  );
}

function Terminals() {
  const s = useStrings(pocketStrings);
  const { projects } = useCodeData();
  const { terminals, ready } = useDeskData();
  const groups = useMemo(() => groupTerminals(projects, terminals.values()), [projects, terminals]);
  if (ready && terminals.size === 0) return <p className="pk-none">{s.noTerminals}</p>;
  return groups.map(({ project, terminals: own }) => (
    <Group
      key={project.id}
      name={project.name}
      of={own}
      row={(terminal) => <TerminalRow key={terminal.id} terminal={terminal} />}
    />
  ));
}

function Group<T>({
  name,
  of,
  row,
}: {
  readonly name: string;
  readonly of: readonly T[];
  readonly row: (one: T) => ReactNode;
}) {
  const s = useStrings(pocketStrings);
  const [whole, setWhole] = useState(false);
  if (of.length === 0) return null;
  const shown = whole || of.length <= FEW + 1 ? of : of.slice(0, FEW);
  return (
    <section>
      <h2>
        <Icon name="folder" size={16} />
        <span>{name}</span>
      </h2>
      <div className="pk-list">
        {shown.map(row)}
        {shown.length < of.length && (
          <button type="button" className="pk-more" onClick={() => setWhole(true)}>
            {s.earlier(of.length - shown.length)}
          </button>
        )}
      </div>
    </section>
  );
}

function ThreadRow({ thread }: { readonly thread: Thread }) {
  const s = useStrings(pocketStrings);
  const c = useStrings(codeStrings);
  const data = useCodeData();
  const workspace = data.workspaces.get(thread.id);
  const attention = attentionOf(thread, workspace);
  const state: SignState = attention ?? (thread.unread ? 'unread' : null);
  const tool = data.providers.find((one) => one.id === thread.providerId)?.name ?? '';
  return (
    <Entry
      lead={<Mark tool={thread.providerId} />}
      name={threadName(data, thread, c.newThread)}
      second={attention === 'needs' ? s.needsYou : attention === 'working' ? s.working : tool}
      at={activityOf(thread, workspace)}
      state={state}
      onOpen={() => open({ at: 'thread', id: thread.id })}
    />
  );
}

function TerminalRow({ terminal }: { readonly terminal: DeskTerminal }) {
  const s = useStrings(pocketStrings);
  const { tools } = useDeskData();
  const { state } = terminal;
  const works = state === 'working' && terminal.tool !== null;
  const sign: SignState =
    state === 'needs' ? 'needs' : works ? 'working' : terminal.unread ? 'unread' : null;
  const tool = tools.find((one) => one.id === terminal.tool)?.name ?? null;
  const second =
    state === 'needs'
      ? s.needsYou
      : works
        ? s.working
        : state === 'asleep'
          ? s.asleep
          : (terminal.serves?.url ?? terminal.branch ?? tool ?? '');
  return (
    <Entry
      lead={<Mark tool={terminal.tool} />}
      name={terminal.title}
      second={second}
      at={terminal.activeAt}
      state={sign}
      onOpen={() => open({ at: 'terminal', id: terminal.id })}
    />
  );
}
