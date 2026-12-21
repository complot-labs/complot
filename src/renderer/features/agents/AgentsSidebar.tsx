import { type DragEvent, type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { Agent, AgentQuestion, AgentStatus, AttentionItem } from '../../../shared/agents';
import type { Language } from '../../../shared/i18n';
import type { Thread } from '../../../shared/sessions';
import { useLanguage, useStrings } from '../../lib/i18n';
import { Button } from '../../ui/Button';
import { ContextMenu } from '../../ui/ContextMenu';
import { EmptyState } from '../../ui/EmptyState';
import { GroupLabel } from '../../ui/GroupLabel';
import { Icon } from '../../ui/Icon';
import { IconButton } from '../../ui/IconButton';
import { Input } from '../../ui/Input';
import { Keycap } from '../../ui/Keycap';
import { MenuItem, MenuSeparator } from '../../ui/Menu';
import { RelativeTime } from '../../ui/RelativeTime';
import { ScrollArea } from '../../ui/ScrollArea';
import { Skeleton } from '../../ui/Skeleton';
import { shell } from '../shell';
import { AgentFace } from './AgentFace';
import { duplicateAgent, reorderAgents, setPaused, updateAgent } from './actions';
import { activityWords } from './activity';
import { ChiefTile } from './chief/ChiefTile';
import { useWorkingForLine } from './chief/roster';
import { openAgentDialog } from './dialogs';
import { clock } from './format';
import { openTeams } from './goals/ReadyTeams';
import { goalStrings } from './goals/strings';
import {
  lastActivity,
  latestConversation,
  reorderPinned,
  rosterGroups,
  type Verb,
  verbOf,
  waitsByAgent,
} from './model';
import { RoomRows } from './rooms/RoomRows';
import { nextOfAgent } from './schedule/model';
import { dueWords, ScheduleEntry } from './schedule/ScheduleEntry';
import { closeSchedule, useSchedule, useScheduleOpen } from './schedule/store';
import { scheduleStrings } from './schedule/strings';
import {
  type AgentsState,
  mainConversation,
  openCreate,
  reloadAgents,
  selectAgent,
  useAgents,
  wireAgents,
} from './store';
import { type AgentsStrings, agentsStrings } from './strings';
import { useHolding } from './tabs';
import { chiefOf, useTeam, wireTeam } from './team';
import { plainLine } from './text';

const VERB_WORDS = {
  answer: 'verbAnswer',
  review: 'verbReview',
  takeOver: 'verbTakeOver',
} as const satisfies Record<Verb, keyof AgentsStrings>;

/** The thread a roster row speaks about: the one its state names, else its main conversation. */
function threadOf(
  state: AgentsState,
  agent: Agent,
  status: AgentStatus | undefined,
): Thread | null {
  const list = state.conversations[agent.id] ?? [];
  const named = status?.threadId ?? null;
  return (
    list.find((entry) => entry.thread.id === named)?.thread ??
    latestConversation(list)?.thread ??
    mainConversation(state, agent.id)?.thread ??
    null
  );
}

interface Preview {
  readonly text: string;
  readonly tone?: 'bad' | 'busy';
}

/**
 * The second line of a row: what the agent is doing or asking, else what else of it waits for
 * the person (why the row stands under "Needs you"), else what it has due next (`next`, within a
 * day), else its last message. One fact at a time, in that order.
 */
function previewOf(
  status: AgentStatus | undefined,
  thread: Thread | null,
  questions: Readonly<Record<string, AgentQuestion>>,
  wait: AttentionItem | undefined,
  language: Language,
  s: AgentsStrings,
  next: string | null = null,
): Preview {
  // A pause, a plan limit and a failure keep their own words; anything calmer gives way.
  const calm = status === undefined || ['idle', 'doneUnread', 'working'].includes(status.state);
  if (wait !== undefined && calm) return { text: wait.text };
  switch (status?.state) {
    // A pause and a plan limit stand in front of a failed turn and say it too.
    case 'paused':
      return status.failed
        ? { text: s.andFailed(s.statePaused), tone: 'bad' }
        : { text: s.statePaused };
    case 'waiting': {
      if (status.waitingFor === 'takeOver') return { text: s.asksTakeOver };
      const question = status.questionId === null ? undefined : questions[status.questionId];
      if (question !== undefined) return { text: question.text };
      // Something to allow names itself ("Run git status?"), as a site's ask does: the chip
      // beside the line already says it waits for a review.
      if (status.waitingFor === 'review' && wait?.kind === 'approval') return { text: wait.text };
      return { text: status.waitingFor === 'review' ? s.asksReview : s.asksAnswer };
    }
    case 'working':
      return { text: activityWords(status, s), tone: 'busy' };
    case 'limited': {
      const limit =
        status.resetsAt === null
          ? s.stateLimited
          : s.stateLimitedUntil(clock(status.resetsAt, language));
      return status.failed ? { text: s.andFailed(limit), tone: 'bad' } : { text: limit };
    }
    case 'failed':
      return { text: status.error ?? s.stateFailed, tone: 'bad' };
    default: {
      // What the agent last said wins; "Next …" stands only where it has said nothing yet, so
      // the line carries one time, beside the row's own.
      const said = plainLine(thread?.preview ?? '');
      if (said !== '') return { text: said };
      if (next !== null) return { text: next };
      return { text: s.noMessages };
    }
  }
}

interface Drag {
  readonly id: string;
  /** The pinned row the pointer is over and the side it would land on; `pin` and `unpin` are the group zones. */
  readonly over: { readonly id: string; readonly after: boolean } | 'pin' | 'unpin' | null;
}

const DRAG_TYPE = 'application/x-complot-agent';

interface RowProps {
  readonly agent: Agent;
  readonly state: AgentsState;
  readonly group: 'needsYou' | 'pinned' | 'rest';
  /** Its oldest thing in the list of what waits for the person, if any. */
  readonly wait: AttentionItem | undefined;
  /** Its neighbors among the pinned agents, for "Move up" and "Move down". */
  readonly before: Agent | null;
  readonly after: Agent | null;
  readonly drag: Drag | null;
  readonly onDrag: (drag: Drag | null) => void;
  readonly onDropped: (drag: Drag) => void;
}

function RosterRow({
  agent,
  state,
  group,
  wait,
  before,
  after,
  drag,
  onDrag,
  onDropped,
}: RowProps) {
  const s = useStrings(agentsStrings);
  const language = useLanguage();
  const status = state.statuses[agent.id];
  const thread = threadOf(state, agent, status);
  const verb = verbOf(status);
  const holding = useHolding(agent.id);
  const w = useStrings(scheduleStrings);
  const { view } = useSchedule();
  const now = Date.now();
  const due = agent.paused ? null : nextOfAgent(view, agent.id, now);
  const next = due === null ? null : w.entryNext(dueWords(due, now, language));
  const preview: Preview = holding
    ? { text: s.youAreInControl, tone: 'busy' }
    : previewOf(status, thread, state.questions, wait, language, s, next);
  // Its work first: an agent on a task of the chief's says whose.
  const forChief = useWorkingForLine(agent.id, status);
  const shown: Preview = holding || forChief === null ? preview : { text: forChief, tone: 'busy' };
  const unread = status?.state === 'doneUnread' || thread?.unread === true;
  const scheduleOpen = useScheduleOpen();
  const selected = !scheduleOpen && state.roomId === null && state.selectedId === agent.id;
  const at = lastActivity(agent, state.conversations[agent.id]);
  const hasMessages = thread !== null && thread.preview !== null;
  const dropSide =
    drag !== null && typeof drag.over === 'object' && drag.over?.id === agent.id
      ? drag.over.after
        ? 'after'
        : 'before'
      : undefined;

  const menu = (
    <>
      <MenuItem icon="pencil" onSelect={() => openAgentDialog('rename', agent)}>
        {s.rename}
      </MenuItem>
      <MenuItem
        icon={agent.pinned ? 'pin-off' : 'pin'}
        onSelect={() => void updateAgent(agent.id, { pinned: !agent.pinned })}
      >
        {agent.pinned ? s.unpin : s.pin}
      </MenuItem>
      {group === 'pinned' && before !== null && (
        <MenuItem
          icon="arrow-up"
          onSelect={() => void reorderAgents(reorderPinned(state.agents, agent.id, before.id))}
        >
          {s.moveUp}
        </MenuItem>
      )}
      {group === 'pinned' && after !== null && (
        <MenuItem
          icon="arrow-down"
          onSelect={() => void reorderAgents(reorderPinned(state.agents, after.id, agent.id))}
        >
          {s.moveDown}
        </MenuItem>
      )}
      <MenuItem
        icon={agent.paused ? 'play' : 'pause'}
        onSelect={() => void setPaused(agent, !agent.paused)}
      >
        {agent.paused ? s.resume : s.pause}
      </MenuItem>
      <MenuItem icon="copy" onSelect={() => void duplicateAgent(agent)}>
        {s.duplicate}
      </MenuItem>
      <MenuItem icon="upload" onSelect={() => openAgentDialog('export', agent)}>
        {s.exportAgent}
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon="trash" tone="danger" onSelect={() => openAgentDialog('delete', agent)}>
        {s.deleteAgent}
      </MenuItem>
    </>
  );

  const onDragOver = (event: DragEvent<HTMLDivElement>): void => {
    if (drag === null || group !== 'pinned' || drag.id === agent.id) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    const box = event.currentTarget.getBoundingClientRect();
    const afterRow = event.clientY > box.top + box.height / 2;
    if (
      typeof drag.over !== 'object' ||
      drag.over?.id !== agent.id ||
      drag.over.after !== afterRow
    ) {
      onDrag({ id: drag.id, over: { id: agent.id, after: afterRow } });
    }
  };

  return (
    <ContextMenu menu={menu}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: dragging is the pointer's way to reorder; the menu has Move up, Move down, Pin */}
      <div
        className="ag-row"
        data-selected={selected ? '' : undefined}
        data-agent={agent.id}
        data-state={status?.state ?? 'idle'}
        data-dragging={drag?.id === agent.id ? '' : undefined}
        data-drop={dropSide}
        draggable
        onDragStart={(event) => {
          event.dataTransfer.setData(DRAG_TYPE, agent.id);
          event.dataTransfer.effectAllowed = 'move';
          onDrag({ id: agent.id, over: null });
        }}
        onDragEnd={() => onDrag(null)}
        onDragOver={onDragOver}
        onDrop={(event) => {
          if (drag === null || typeof drag.over !== 'object' || drag.over === null) return;
          event.preventDefault();
          event.stopPropagation();
          onDropped(drag);
        }}
      >
        <button
          type="button"
          className="ag-row-hit"
          aria-current={selected ? 'true' : undefined}
          onClick={() => {
            closeSchedule();
            selectAgent(agent.id);
            shell.closeSidebarSheet();
          }}
        >
          {/* The row writes the role and the state beside the character: no hint repeats them. */}
          <AgentFace agent={agent} status={status} size={32} hint={false} />
          <span className="ag-row-text">
            <span className="ag-row-line">
              <span className="ag-row-name">{agent.name}</span>
              {/* Beside an action the role would be a fragment ("Finds a…"): it gives way whole. */}
              {agent.role !== '' && verb === null && (
                <span className="ag-row-role">{agent.role}</span>
              )}
            </span>
            <span className="ag-row-preview" data-tone={shown.tone}>
              {shown.text}
            </span>
          </span>
          <span className="ag-row-trail">
            {verb !== null ? (
              <span className="ag-verb">{s[VERB_WORDS[verb]]}</span>
            ) : unread ? (
              <span className="ag-unread" role="img" aria-label={s.unread} />
            ) : hasMessages ? (
              <RelativeTime date={at} />
            ) : null}
          </span>
        </button>
      </div>
    </ContextMenu>
  );
}

function RosterSkeleton() {
  return (
    <div className="ag-roster-skeleton" aria-hidden="true">
      {[62, 48, 70].map((width) => (
        <div key={width} className="ag-row">
          <span className="ag-row-hit">
            <Skeleton shape="circle" width="32px" height="32px" />
            <span className="ag-row-text">
              <Skeleton width={`${width}%`} />
              <Skeleton width={`${width + 20}%`} />
            </span>
          </span>
        </div>
      ))}
    </div>
  );
}

/** The roster: every agent with its live face, grouped by who needs the person. */
export function AgentsSidebar() {
  const s = useStrings(agentsStrings);
  const g = useStrings(goalStrings);
  const state = useAgents();
  const [query, setQuery] = useState('');
  const [drag, setDrag] = useState<Drag | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const team = useTeam();
  useEffect(wireAgents, []);
  useEffect(wireTeam, []);
  // The chief of staff has its own place on top; the groups hold everyone else.
  const chief = chiefOf(state);
  const others = useMemo(() => state.agents.filter((agent) => !agent.primary), [state.agents]);
  // What the chief's tile counts, by agent: whoever has a thing in it stands under "Needs you".
  const waits = useMemo(() => waitsByAgent(team.attention.items), [team.attention.items]);

  const groups = useMemo(
    () =>
      rosterGroups(
        others,
        state.statuses,
        (agent) => lastActivity(agent, state.conversations[agent.id]),
        query,
        waits,
      ),
    [others, state.statuses, state.conversations, query, waits],
  );
  const shown = groups.needsYou.length + groups.pinned.length + groups.rest.length;
  const searching = query.trim() !== '';
  const roomsShown = !searching && (team.rooms.length > 0 || state.agents.length >= 2);
  const dragged =
    drag === null ? null : (state.agents.find((agent) => agent.id === drag.id) ?? null);

  const dropped = (at: Drag): void => {
    setDrag(null);
    const agent = state.agents.find((entry) => entry.id === at.id);
    if (agent === undefined || at.over === null) return;
    if (at.over === 'unpin') {
      if (agent.pinned) void updateAgent(agent.id, { pinned: false });
      return;
    }
    let beforeId: string | null = null;
    if (at.over !== 'pin') {
      const index = groups.pinned.findIndex((entry) => entry.id === (at.over as { id: string }).id);
      const target = at.over.after ? groups.pinned[index + 1] : groups.pinned[index];
      beforeId = target?.id ?? null;
      if (beforeId === agent.id) return;
    }
    const ids = reorderPinned(state.agents, agent.id, beforeId);
    void (async () => {
      if (!agent.pinned) await updateAgent(agent.id, { pinned: true });
      await reorderAgents(ids);
    })();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const rows = [...(list.current?.querySelectorAll<HTMLElement>('.ag-row-hit') ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    const next = rows[at + (event.key === 'ArrowDown' ? 1 : -1)];
    if (next === undefined) return;
    event.preventDefault();
    next.focus();
  };

  const rows = (agents: readonly Agent[], group: RowProps['group']) =>
    agents.map((agent, index) => (
      <RosterRow
        key={agent.id}
        agent={agent}
        state={state}
        group={group}
        wait={waits.get(agent.id)}
        before={group === 'pinned' ? (agents[index - 1] ?? null) : null}
        after={group === 'pinned' ? (agents[index + 1] ?? null) : null}
        drag={drag}
        onDrag={setDrag}
        onDropped={dropped}
      />
    ));

  const zone = (over: 'pin' | 'unpin') => ({
    onDragOver: (event: DragEvent<HTMLElement>): void => {
      if (drag === null || dragged === null) return;
      if (over === 'unpin' && !dragged.pinned) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      if (drag.over !== over) setDrag({ id: drag.id, over });
    },
    onDrop: (event: DragEvent<HTMLElement>): void => {
      if (drag === null || drag.over !== over) return;
      event.preventDefault();
      dropped(drag);
    },
  });

  return (
    <nav aria-label={s.agents} className="ag-roster">
      {state.phase === 'ready' && <ChiefTile state={state} team={team} chief={chief} />}
      <div className="ag-roster-top">
        {/* A row like the ones under it: its glyph and its words start where theirs do. */}
        <div className="ui-row" data-size="28" data-interactive="">
          <button
            type="button"
            className="ui-row-hit"
            data-action="new-agent"
            onClick={() => openCreate()}
          >
            <span className="ui-row-lead">
              <Icon name="plus" />
            </span>
            <span className="ui-row-title">{s.newAgent}</span>
          </button>
          <span className="ui-row-trail ui-row-reveal">
            <Keycap shortcut="agents.new" />
          </span>
        </div>
        <div className="ui-row" data-size="28" data-interactive="">
          <button type="button" className="ui-row-hit" data-action="new-team" onClick={openTeams}>
            <span className="ui-row-lead">
              <Icon name="users" />
            </span>
            <span className="ui-row-title">{g.newTeam}</span>
          </button>
        </div>
        {/* Search has something to find from the third agent on. */}
        {state.agents.length > 2 && (
          <Input
            size={28}
            icon="search"
            type="search"
            value={query}
            placeholder={s.searchAgents}
            aria-label={s.searchAgents}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && query !== '') {
                event.stopPropagation();
                setQuery('');
              }
            }}
            trailing={
              query === '' ? undefined : (
                <IconButton label={s.clearSearch} icon="x" size={24} onClick={() => setQuery('')} />
              )
            }
          />
        )}
      </div>
      {state.phase === 'loading' && <RosterSkeleton />}
      {state.phase === 'error' && (
        <EmptyState
          size="sm"
          icon="circle-alert"
          title={s.loadFailed}
          line={state.error}
          action={
            <Button size={28} variant="outline" onClick={() => void reloadAgents()}>
              {s.retry}
            </Button>
          }
        />
      )}
      {state.phase === 'ready' && state.agents.length === 0 && (
        <EmptyState size="sm" line={s.noAgents} />
      )}
      {state.phase === 'ready' && searching && shown === 0 && (
        <EmptyState size="sm" line={s.noMatches(query.trim())} />
      )}
      {state.phase === 'ready' && (shown > 0 || roomsShown) && (
        <ScrollArea className="ag-roster-scroll" viewportClassName="ag-roster-view" fade>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys move between the rows, which are buttons */}
          <div ref={list} className="ag-roster-list" onKeyDown={onKeyDown}>
            {groups.needsYou.length > 0 && (
              <section className="ag-group" aria-label={s.groupNeedsYou(groups.needsYou.length)}>
                {/* Under the chief's tile, which leads with how many things need the person, the
                    rows carry no label of the same words (one says it). */}
                {chief === null && (
                  <GroupLabel>{s.groupNeedsYou(groups.needsYou.length)}</GroupLabel>
                )}
                {rows(groups.needsYou, 'needsYou')}
              </section>
            )}
            {(groups.pinned.length > 0 || (dragged !== null && !dragged.pinned)) && (
              <section
                className="ag-group"
                aria-label={s.groupPinned}
                data-over={drag?.over === 'pin' ? '' : undefined}
                {...zone('pin')}
              >
                <GroupLabel>{s.groupPinned}</GroupLabel>
                {rows(groups.pinned, 'pinned')}
                {groups.pinned.length === 0 && <p className="ag-dropzone">{s.dropToPin}</p>}
              </section>
            )}
            {groups.rest.length > 0 && (
              <section
                className="ag-group"
                aria-label={s.groupAgents}
                data-over={drag?.over === 'unpin' ? '' : undefined}
                {...zone('unpin')}
              >
                {(groups.needsYou.length > 0 || groups.pinned.length > 0 || dragged !== null) && (
                  <GroupLabel>{s.groupAgents}</GroupLabel>
                )}
                {rows(groups.rest, 'rest')}
              </section>
            )}
            {roomsShown && <RoomRows state={state} team={team} />}
          </div>
        </ScrollArea>
      )}
      {state.phase === 'ready' && <ScheduleEntry />}
    </nav>
  );
}
