import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { AgentFace } from '../../renderer/features/agents/AgentFace';
import { activityWords } from '../../renderer/features/agents/activity';
import { useAgents } from '../../renderer/features/agents/store';
import { agentsStrings } from '../../renderer/features/agents/strings';
import { projectIdOf, titleOf } from '../../renderer/features/code/derive';
import { type CodeData, useCodeData } from '../../renderer/features/code/state';
import { codeStrings } from '../../renderer/features/code/strings';
import { useDeskData } from '../../renderer/features/desk/state';
import { WorkingIndicator } from '../../renderer/features/motif/indicator/WorkingIndicator';
import { useThreadItems } from '../../renderer/features/thread/items';
import { threadStrings } from '../../renderer/features/thread/strings';
import { useStrings } from '../../renderer/lib/i18n';
import { Icon } from '../../renderer/ui/Icon';
import { Skeleton } from '../../renderer/ui/Skeleton';
import { requestStands, type Thread } from '../../shared/sessions';
import { AgentAsk } from '../agents/AgentAsk';
import { useAttention, useAttentionRead } from '../data';
import { open } from '../nav';
import { Ask } from '../parts/Ask';
import { Mark, Entry as Row, Wide } from '../parts/bits';
import { answerRequest, settleRequest } from '../parts/Room';
import { Hint } from '../road/Hint';
import { useOpen } from '../road/watch';
import { pocketStrings } from '../strings';
import { type Entry, nowLists, type Since, stepNow } from './model';
import { Update } from './Update';
import { stepWords } from './words';

/** An answered card says what goes on now for this long, then gives its place back. */
const TOOK_MS = 1700;
const GIVES_MS = 340;
const LATE_MS = 1200;
/** Conversations of this many are read ahead of a press. */
const READ_AHEAD = 6;

export const threadName = (data: CodeData, thread: Thread, placeholder: string): string =>
  titleOf(thread, data.workspaces.get(thread.id), placeholder);

export const projectName = (data: CodeData, thread: Thread): string | null => {
  const id = projectIdOf(thread, data.workspaces.get(thread.id));
  return data.projects.find((project) => project.id === id)?.name ?? null;
};

/** The first list is drawn once and whole; one of its parts that is late is not waited for long. */
function useWhole(first: boolean, rest: boolean): boolean {
  const [whole, setWhole] = useState(first && rest);
  useEffect(() => {
    if (whole || !first) return;
    if (rest) return setWhole(true);
    const timer = setTimeout(() => setWhole(true), LATE_MS);
    return () => clearTimeout(timer);
  }, [whole, first, rest]);
  return whole;
}

/** What waits, what works and what is done, of the three stores, with the count of the first. */
export function useNow() {
  const code = useCodeData();
  const desk = useDeskData();
  const agents = useAgents();
  const attention = useAttention();
  const since = useRef<Since>(new Map());
  const lists = useMemo(
    () => nowLists(code, desk, agents, attention, since.current),
    [code, desk, agents, attention],
  );
  const read = useAttentionRead();
  const ready = useWhole(code.ready, desk.ready && read);
  return { code, desk, agents, lists, ready };
}

type NowData = ReturnType<typeof useNow>;

export function Now({ data }: { readonly data: NowData }) {
  const s = useStrings(pocketStrings);
  const { lists, ready } = data;
  const { shown, answer } = useAnswered(lists.needs);
  // One that was answered a moment ago is still in its card: it is not a row too.
  const held = new Set(shown.map(({ entry }) => entry.key));
  const rows = (entries: readonly Entry[]): readonly Entry[] =>
    entries.filter((entry) => !held.has(entry.key));
  const waits = lists.needs.length;
  const ahead = [...lists.needs, ...lists.working].slice(0, READ_AHEAD).map((entry) => entry.key);
  const reads = new Set(ahead);
  // Its lists come in pieces: what is drawn first is whole, or it says that it is on its way.
  if (!ready) return <Waiting />;
  return (
    <>
      <Update />
      <Hint />
      <h2>
        {s.needsYou}
        {waits > 0 && <em>{waits}</em>}
      </h2>
      {shown.length === 0 && <p className="pk-none">{s.nothingWaits}</p>}
      {shown.map(({ entry, took }) => (
        <div key={entry.key} className="pk-slot" data-gone={took === 'gone' ? '' : undefined}>
          <NeedsCard
            data={data}
            entry={entry}
            took={took !== null}
            onAnswered={() => answer(entry)}
          />
        </div>
      ))}
      <Section title={s.working} entries={rows(lists.working)} data={data} reads={reads} />
      <Section title={s.done} entries={rows(lists.done)} data={data} reads={reads} />
    </>
  );
}

function Waiting() {
  return (
    <div className="pk-waiting" aria-hidden="true">
      <Skeleton width="30%" />
      <Skeleton className="pk-waiting-card" />
      <Skeleton className="pk-waiting-card" />
    </div>
  );
}

interface Shown {
  readonly entry: Entry;
  readonly took: 'now' | 'gone' | null;
}

/** What waits, and what was answered a moment ago in the place it had. */
function useAnswered(needs: readonly Entry[]): {
  readonly shown: readonly Shown[];
  readonly answer: (entry: Entry) => void;
} {
  const [took, setTook] = useState<ReadonlyMap<string, Shown>>(new Map());
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const kept = timers.current;
    return () => {
      for (const timer of kept) clearTimeout(timer);
    };
  }, []);
  const later = (ms: number, act: () => void): void => {
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      act();
    }, ms);
    timers.current.add(timer);
  };
  const answer = (entry: Entry): void => {
    const put = (shown: Shown | null): void =>
      setTook((now) => {
        const next = new Map(now);
        if (shown === null) next.delete(entry.key);
        else next.set(entry.key, shown);
        return next;
      });
    put({ entry, took: 'now' });
    later(TOOK_MS, () => put({ entry, took: 'gone' }));
    later(TOOK_MS + GIVES_MS, () => put(null));
  };
  const shown = [
    ...needs.filter((entry) => !took.has(entry.key)).map((entry) => ({ entry, took: null })),
    ...took.values(),
  ].sort((a, b) => a.entry.at - b.entry.at || a.entry.key.localeCompare(b.entry.key));
  return { shown, answer };
}

// --------------------------------------------------------------------- cards

interface CardProps {
  readonly data: NowData;
  readonly entry: Entry;
  /** It was answered a moment ago. */
  readonly took: boolean;
  readonly onAnswered: () => void;
}

function CardHead({
  mark,
  name,
  second,
  onOpen,
}: {
  readonly mark: ReactNode;
  readonly name: string;
  readonly second: string | null;
  readonly onOpen: () => void;
}) {
  return (
    <button type="button" className="pk-card-head" onClick={onOpen}>
      {mark}
      <span className="pk-words">
        <b>{name}</b>
        {second !== null && <small>{second}</small>}
      </span>
      <Icon name="chevron-right" size={16} />
    </button>
  );
}

/** Answered: what goes on now, for a moment. */
function Took({ words, works }: { readonly words: string; readonly works: boolean }) {
  return (
    <p className="pk-took" role="status">
      {works ? <WorkingIndicator size={14} pattern="work" /> : <Icon name="check" size={16} />}
      <span>{words}</span>
    </p>
  );
}

function NeedsCard(props: CardProps) {
  const { entry, data, took, onAnswered } = props;
  const s = useStrings(pocketStrings);
  if (entry.kind === 'thread') return <ThreadCard {...props} thread={entry.thread} />;
  if (entry.kind === 'terminal') {
    const { terminal } = entry;
    const project = data.code.projects.find(({ id }) => id === terminal.projectId)?.name ?? null;
    const go = (): void => open({ at: 'terminal', id: terminal.id });
    return (
      <article className="pk-card">
        <CardHead
          mark={<Mark tool={terminal.tool} />}
          name={terminal.title}
          second={project}
          onOpen={go}
        />
        <div className="pk-ask">
          <Wide onPress={go}>{s.openTerminal}</Wide>
        </div>
      </article>
    );
  }
  const { agent, item } = entry;
  return (
    <article className="pk-card">
      <CardHead
        mark={
          <AgentFace agent={agent} status={data.agents.statuses[agent.id]} size={24} hint={false} />
        }
        name={agent.name}
        second={agent.role === '' ? null : agent.role}
        onOpen={() => open({ at: 'agent', id: agent.id })}
      />
      {took || item === null ? (
        <Took words={s.answered} works={false} />
      ) : (
        <AgentAsk item={item} onAnswered={onAnswered} />
      )}
    </article>
  );
}

function ThreadCard({
  data,
  thread: asked,
  took,
  onAnswered,
}: CardProps & { readonly thread: Thread }) {
  const s = useStrings(pocketStrings);
  const c = useStrings(codeStrings);
  const t = useStrings(threadStrings);
  const thread = data.code.threads.get(asked.id) ?? asked;
  const workspace = data.code.workspaces.get(thread.id);
  const { items, loaded } = useThreadItems(thread.id);
  useOpen('thread', thread.id, 1);
  const wanted = thread.pendingRequestId ?? thread.lapsed?.requestId ?? null;
  const request =
    items.findLast(
      (item) =>
        item.kind === 'request' &&
        requestStands(item.request) &&
        (wanted === null || item.request.id === wanted),
    ) ?? null;
  const go = (): void => open({ at: 'thread', id: thread.id });
  const works = thread.state === 'running';
  const failed =
    workspace?.state === 'failed'
      ? s.copyFailed
      : (items.findLast((item) => item.kind === 'turnEnd')?.summary.error ?? t.turnFailed);
  return (
    <article className="pk-card">
      <CardHead
        mark={<Mark tool={thread.providerId} />}
        name={threadName(data.code, thread, c.newThread)}
        second={projectName(data.code, thread)}
        onOpen={go}
      />
      {took ? (
        <Took
          works={works}
          words={works ? (stepWords(stepNow(items), thread.cwd, t) ?? s.working) : s.answered}
        />
      ) : request?.kind === 'request' ? (
        <Ask
          key={request.request.id}
          request={request.request}
          cwd={thread.cwd}
          onAnswer={(answer) => {
            onAnswered();
            answerRequest(thread.id, request.request.id, answer);
          }}
          onSettle={(act, answer) => {
            onAnswered();
            settleRequest(thread.id, request.request.id, act, answer);
          }}
        />
      ) : (
        <div className="pk-ask">
          {thread.state === 'failed' || workspace?.state === 'failed' ? (
            <p className="pk-why" data-tone="bad">
              {failed}
            </p>
          ) : (
            !loaded && <Skeleton />
          )}
          {loaded && <Wide onPress={go}>{s.openIt}</Wide>}
        </div>
      )}
    </article>
  );
}

// ---------------------------------------------------------------------- rows

interface SectionProps {
  readonly title: string;
  readonly entries: readonly Entry[];
  readonly data: NowData;
  readonly reads: ReadonlySet<string>;
}

function Section({ title, entries, data, reads }: SectionProps) {
  if (entries.length === 0) return null;
  return (
    <section>
      <h2>{title}</h2>
      <div className="pk-list">
        {entries.map((entry) => (
          <NowRow key={entry.key} entry={entry} data={data} reads={reads.has(entry.key)} />
        ))}
      </div>
    </section>
  );
}

function NowRow({
  entry,
  data,
  reads,
}: {
  readonly entry: Entry;
  readonly data: NowData;
  readonly reads: boolean;
}) {
  const s = useStrings(pocketStrings);
  const c = useStrings(codeStrings);
  const a = useStrings(agentsStrings);
  if (entry.kind === 'thread') {
    const { thread } = entry;
    const project = projectName(data.code, thread) ?? s.withoutProject;
    const files = data.code.workspaces.get(thread.id)?.changes?.files ?? 0;
    const working = !thread.unread || thread.state === 'running';
    return (
      <Row
        lead={<Mark tool={thread.providerId} />}
        name={threadName(data.code, thread, c.newThread)}
        second={
          working && reads ? (
            <ThreadStep thread={thread} instead={project} />
          ) : files > 0 ? (
            `${project} · ${s.files(files)}`
          ) : (
            project
          )
        }
        at={entry.at}
        state={working ? 'working' : 'unread'}
        onOpen={() => open({ at: 'thread', id: thread.id })}
      />
    );
  }
  if (entry.kind === 'terminal') {
    const { terminal } = entry;
    return (
      <Row
        lead={<Mark tool={terminal.tool} />}
        name={terminal.title}
        second={data.code.projects.find(({ id }) => id === terminal.projectId)?.name ?? ''}
        at={entry.at}
        state={terminal.state === 'working' ? 'working' : 'unread'}
        onOpen={() => open({ at: 'terminal', id: terminal.id })}
      />
    );
  }
  const { agent } = entry;
  const status = data.agents.statuses[agent.id];
  const works = status?.state === 'working';
  return (
    <Row
      lead={<AgentFace agent={agent} status={status} size={32} hint={false} />}
      name={agent.name}
      second={works ? activityWords(status, a) : agent.role}
      at={entry.at}
      state={works ? 'working' : 'unread'}
      onOpen={() => open({ at: 'agent', id: agent.id })}
    />
  );
}

/** What a thread is at right now, once its last words are here. */
function ThreadStep({ thread, instead }: { readonly thread: Thread; readonly instead: string }) {
  const t = useStrings(threadStrings);
  const { items } = useThreadItems(thread.id);
  useOpen('thread', thread.id, 2);
  return <>{stepWords(stepNow(items), thread.cwd, t) ?? instead}</>;
}
