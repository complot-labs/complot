/**
 * Sub-agents in a thread: the chip above the message pill that says how many
 * are at work, the list it opens, and one sub-agent's own view, drawn in the
 * thread's place while the main conversation keeps running, unseen and where
 * it was, under it.
 */
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import type { Item } from '../../../shared/sessions';
import { useStrings } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { Popover } from '../../ui/Popover';
import { ThreadContext, type ThreadContextValue } from './context';
import { formatDuration } from './format';
import { WorkingIndicator } from './motif';
import { Prose } from './Prose';
import { type ThreadStrings, threadStrings } from './strings';
import { type Subagent, subagentById, subagentWork, turnSubagents } from './subagent-model';
import { Elapsed, WorkingRow, WorkRow } from './Work';

function stateWord(agent: Subagent, s: ThreadStrings): string {
  switch (agent.state) {
    case 'running':
      return s.working;
    case 'done':
      return s.stepDone;
    case 'failed':
      return s.failed;
    case 'stopped':
      return s.stopped;
  }
}

function StateMark({ agent, s }: { readonly agent: Subagent; readonly s: ThreadStrings }) {
  return (
    <span className="th-agent-mark" role="img" aria-label={stateWord(agent, s)}>
      {agent.state === 'running' ? (
        <WorkingIndicator size={12} />
      ) : (
        <Icon
          name={
            agent.state === 'done'
              ? 'circle-check'
              : agent.state === 'failed'
                ? 'circle-x'
                : 'circle-slash'
          }
          size={14}
        />
      )}
    </span>
  );
}

/** How long it has run, ticking while it runs. */
function RunTime({ agent }: { readonly agent: Subagent }) {
  if (agent.state === 'running') return <Elapsed since={agent.startedAt} />;
  if (agent.endedAt === null) return null;
  const took = agent.endedAt - agent.startedAt;
  return took >= 1000 ? <span className="th-row-result">{formatDuration(took)}</span> : null;
}

export interface SubagentsChipProps {
  readonly items: readonly Item[];
  /** The thread runs a turn. */
  readonly running: boolean;
  /** A sub-agent was chosen: its view takes the thread's place. */
  readonly onOpen: (id: string) => void;
}

/**
 * "Working 3" above the message pill while sub-agents of the turn are at work;
 * nothing at all otherwise. A press lists the turn's sub-agents.
 */
export function SubagentsChip({ items, running, onOpen }: SubagentsChipProps) {
  const s = useStrings(threadStrings);
  const { list, working } = useMemo(() => turnSubagents(items, running), [items, running]);
  const [open, setOpen] = useState(false);
  if (working === 0) return null;
  return (
    <Popover
      side="top"
      align="start"
      title={s.subagents}
      hideTitle
      className="th-agents-list"
      open={open}
      onOpenChange={setOpen}
      trigger={
        <button
          type="button"
          className="th-agents-chip"
          data-chip="own"
          data-control="subagents"
          aria-label={s.subagentsWorking(working)}
        >
          <Icon name="sub-agent" size={14} />
          <span className="ui-label">{s.working}</span>
          <span className="ui-label th-agents-n" data-numeric="">
            {working}
          </span>
        </button>
      }
    >
      {/* The popover stands outside the thread: `th-scope` gives it the thread's own values. */}
      <ul className="th-scope th-agents">
        {list.map((agent) => (
          <li key={agent.id}>
            <button
              type="button"
              className="th-agent"
              data-state={agent.state}
              onClick={() => {
                setOpen(false);
                onOpen(agent.id);
              }}
            >
              <span className="th-agent-line">
                <StateMark agent={agent} s={s} />
                <span className="th-agent-name">{agent.name}</span>
                {agent.kind !== null && <span className="th-agent-kind">{agent.kind}</span>}
                <span className="th-row-fill" />
                <RunTime agent={agent} />
              </span>
              {agent.now !== null && <span className="th-agent-now">{agent.now}</span>}
            </button>
          </li>
        ))}
      </ul>
    </Popover>
  );
}

export interface SubagentFrameProps {
  readonly items: readonly Item[];
  /** The id of the call that started the sub-agent shown; `null`: the main conversation. */
  readonly open: string | null;
  readonly onBack: () => void;
  /** The thread's working folder: a path under it is written from it. */
  readonly cwd?: string | null;
  /** The main conversation. It stays mounted while a sub-agent is shown, so it keeps its place. */
  readonly children: ReactNode;
}

/** The main conversation, or one sub-agent's view in its place. */
export function SubagentFrame({ items, open, onBack, cwd = null, children }: SubagentFrameProps) {
  const agent = useMemo(() => (open === null ? null : subagentById(items, open)), [items, open]);
  return (
    <>
      <div
        className="th-sub-main"
        data-away={agent === null ? undefined : ''}
        aria-hidden={agent === null ? undefined : true}
      >
        {children}
      </div>
      {agent !== null && (
        <SubagentView key={agent.id} items={items} agent={agent} cwd={cwd} onBack={onBack} />
      )}
    </>
  );
}

const NO_ACTIONS = {};

interface SubagentViewProps {
  readonly items: readonly Item[];
  readonly agent: Subagent;
  readonly cwd: string | null;
  readonly onBack: () => void;
}

function SubagentView({ items, agent, cwd, onBack }: SubagentViewProps) {
  const s = useStrings(threadStrings);
  const nodes = useMemo(() => subagentWork(items, agent.id), [items, agent.id]);
  const context = useMemo<ThreadContextValue>(
    () => ({ actions: NO_ACTIONS, showReasoning: true, cwd }),
    [cwd],
  );

  // Esc leads back, unless something open on the way (a menu, a popover) took it first.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      onBack();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack]);

  const live = agent.state === 'running';
  let activeId: string | null = null;
  if (live) {
    const steps = nodes.flatMap(function flat(node): string[] {
      return node.item.kind === 'tool' && node.item.tool.status === 'running'
        ? [node.item.id, ...node.children.flatMap(flat)]
        : node.children.flatMap(flat);
    });
    activeId = steps.at(-1) ?? null;
  }

  return (
    <ThreadContext.Provider value={context}>
      <section className="th-root th-sub-view" aria-label={agent.name}>
        <div className="th-scroll">
          <div className="th-col th-sub-col">
            <button type="button" className="th-sub-back" onClick={onBack}>
              <Icon name="arrow-left" size={14} />
              <span>{s.mainChat}</span>
            </button>
            <header className="th-sub-head">
              <Icon name="sub-agent" size={16} className="th-sub-glyph" />
              <h2 className="th-sub-name">{agent.name}</h2>
              {agent.kind !== null && <span className="th-agent-kind">{agent.kind}</span>}
              <span className="th-row-fill" />
              <StateMark agent={agent} s={s} />
              <RunTime agent={agent} />
            </header>
            {agent.prompt !== null && (
              <div className="th-sub-part">
                <span className="th-well-label">{s.subagentTask}</span>
                <div className="th-said-text">{agent.prompt}</div>
              </div>
            )}
            {nodes.length > 0 && (
              <div className="th-work th-sub-part">
                {nodes.map((node) => (
                  <WorkRow key={node.item.id} node={node} live={live} activeId={activeId} />
                ))}
              </div>
            )}
            {live && activeId === null && <WorkingRow since={agent.startedAt} />}
            {agent.result !== null && (
              <div className="th-sub-part">
                <span className="th-well-label">{s.subagentResult}</span>
                <Prose text={agent.result} />
              </div>
            )}
          </div>
        </div>
      </section>
    </ThreadContext.Provider>
  );
}
