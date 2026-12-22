/**
 * A plan of the chief of staff, where it was made: one live view of every task, who has it and
 * how it stands. A row opens to what was asked, what came of it and what the person can change.
 * What the plan needs from the person stands on it, once: a project to allow, an answer, a
 * review. Nothing else about the plan is written in the conversation until its last word.
 */
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import type { Agent } from '../../../../shared/agents';
import type { Goal, GoalTask, OwnerChoice, TaskOwner } from '../../../../shared/goals';
import type { Item } from '../../../../shared/sessions';
import { host } from '../../../lib/host';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { Icon, type IconName } from '../../../ui/Icon';
import { IconButton } from '../../../ui/IconButton';
import { Menu, MenuItem } from '../../../ui/Menu';
import { formatReset } from '../../thread/format';
import { AgentFace } from '../AgentFace';
import { fail } from '../actions';
import { activityWords } from '../activity';
import { agentOf, useAgents } from '../store';
import { agentsStrings } from '../strings';
import { openAsk, useTeam } from '../team';
import { AddTask } from './AddTask';
import { markOf, progressOf, type TaskMark } from './model';
import { openTaskWork } from './open-work';
import { keep, setOnScreen, useGoal } from './store';
import { goalStrings } from './strings';
import { TaskDetails } from './TaskDetails';

type NoticeItem = Extract<Item, { kind: 'notice' }>;

const MARKS: Readonly<Record<TaskMark, IconName>> = {
  waiting: 'circle-dashed',
  held: 'circle-pause',
  working: 'circle-dot',
  needsYou: 'circle-help',
  toCheck: 'circle-check',
  done: 'circle-check',
  failed: 'circle-x',
  stopped: 'circle-slash',
};

/** Who has it: a character and its name, or the project its thread of Code works in. */
function Owner({ task, agent }: { readonly task: GoalTask; readonly agent: Agent | null }) {
  const { statuses } = useAgents();
  const { owner } = task;
  if (owner.kind === 'code') {
    return (
      <span className="gl-owner" data-owner="code">
        <Icon name="git-branch" size={14} />
        <span className="gl-owner-name">{owner.name}</span>
      </span>
    );
  }
  const live = task.state === 'working';
  return (
    <span className="gl-owner" data-owner="agent">
      {agent !== null && (
        <AgentFace
          agent={agent}
          status={live ? statuses[agent.id] : undefined}
          size={20}
          still={!live}
          hint={false}
        />
      )}
      <span className="gl-owner-name">{agent?.name ?? owner.name}</span>
    </span>
  );
}

const sameOwner = (a: TaskOwner, b: TaskOwner): boolean =>
  a.kind === 'agent'
    ? b.kind === 'agent' && a.agentId === b.agentId
    : b.kind === 'code' && a.projectId === b.projectId;

/** The end of a row: what it waits for, what it does, or the one thing the person can do. */
function TaskEnd({ goal, task }: { readonly goal: Goal; readonly task: GoalTask }): ReactNode {
  const s = useStrings(goalStrings);
  const a = useStrings(agentsStrings);
  const language = useLanguage();
  const { statuses } = useAgents();
  const { hold, owner } = task;
  // Its thread is done and what it made is not home: the same reading "Needs you" counts.
  const theirs = useTeam().attention.items.some(
    (item) => item.kind === 'ready' && item.subjectId === task.threadId,
  );
  const say = (words: string, tone?: string) => (
    <span className="gl-state" data-tone={tone} title={words}>
      {words}
    </span>
  );
  if (hold?.kind === 'person') {
    const verb =
      hold.verb === 'answer'
        ? a.verbAnswer
        : hold.verb === 'review'
          ? a.verbReview
          : a.verbTakeOver;
    return (
      <Button
        size={24}
        variant="warn"
        className="gl-verb"
        data-action="answer-task"
        onClick={() => {
          if (owner.kind === 'agent' && task.threadId !== null) {
            openAsk(owner.agentId, task.threadId, hold.questionId);
          } else openTaskWork(task);
        }}
      >
        {verb}
      </Button>
    );
  }
  switch (task.state) {
    case 'waiting':
      switch (hold?.kind) {
        case 'after': {
          const first = goal.tasks.find((entry) => entry.number === hold.tasks[0]);
          // Who has it says it in the room there is; its name is one press away, on its own row.
          return say(
            hold.tasks.length === 1 && first !== undefined
              ? s.after(sameOwner(first.owner, owner) ? first.title : first.owner.name)
              : s.afterMany(hold.tasks.length),
          );
        }
        case 'limit':
          return say(
            hold.until === null
              ? s.limit
              : s.limitUntil(formatReset(hold.until, Date.now(), language)),
            'warn',
          );
        case 'signIn':
          return say(s.signIn, 'warn');
        case 'paused':
          return say(s.paused);
        case 'allow':
          return say(s.allowFirst, 'warn');
        default:
          return say(s.turn);
      }
    case 'working': {
      if (hold?.kind === 'checks') return say(s.checks, 'busy');
      if (hold?.kind === 'turn') return say(s.turn);
      if (hold?.kind === 'signIn') return say(s.signIn, 'warn');
      if (hold?.kind === 'limit') {
        return say(
          hold.until === null
            ? s.limit
            : s.limitUntil(formatReset(hold.until, Date.now(), language)),
          'warn',
        );
      }
      const status = owner.kind === 'agent' ? statuses[owner.agentId] : undefined;
      const here = status?.state === 'working' && status.threadId === task.threadId;
      return say(here ? activityWords(status, a) : s.working, 'busy');
    }
    case 'answered':
      return say(s.toCheck);
    case 'done':
      if (theirs) {
        return (
          <Button
            size={24}
            variant="warn"
            className="gl-verb"
            data-action="take-home"
            onClick={() => openTaskWork(task)}
          >
            {a.verbReview}
          </Button>
        );
      }
      return task.code?.pullRequest == null ? null : say(`#${task.code.pullRequest.number}`);
    case 'failed':
      return say(s.failed, 'bad');
    default:
      return say(task.skipped ? s.skipped : s.stopped);
  }
}

function TaskRow({
  goal,
  task,
  open,
  onOpen,
}: {
  readonly goal: Goal;
  readonly task: GoalTask;
  readonly open: boolean;
  readonly onOpen: (open: boolean) => void;
}) {
  const s = useStrings(goalStrings);
  const state = useAgents();
  const id = useId();
  const mark = markOf(task);
  const agent = task.owner.kind === 'agent' ? agentOf(state, task.owner.agentId) : null;
  return (
    <li
      className="gl-task"
      data-task={task.number}
      data-mark={mark}
      data-open={open ? '' : undefined}
    >
      <div className="gl-row">
        {/* The whole row opens it; the one control a row can hold sits above this. */}
        <button
          type="button"
          className="gl-row-hit"
          aria-expanded={open}
          aria-controls={id}
          aria-label={s.openTask(task.title)}
          onClick={() => onOpen(!open)}
        />
        <span className="gl-mark" data-mark={mark}>
          <Icon name={MARKS[mark]} size={16} />
        </span>
        <span className="gl-title" title={task.title}>
          {task.title}
        </span>
        <Owner task={task} agent={agent} />
        <span className="gl-end">
          <TaskEnd goal={goal} task={task} />
        </span>
        <Icon name="chevron-right" size={12} className="gl-chevron" />
      </div>
      {open && (
        <div id={id} className="gl-details">
          <TaskDetails goal={goal} task={task} />
        </div>
      )}
    </li>
  );
}

/** A project the plan's tasks need: asked once, for all of them, and kept. */
function AskToStart({
  goal,
  chief,
  ask,
}: {
  readonly goal: Goal;
  readonly chief: string;
  readonly ask: Goal['asks'][number];
}) {
  const s = useStrings(goalStrings);
  const answer = (yes: boolean) =>
    host.call('goals.allow', { goalId: goal.id, projectId: ask.projectId, yes }).then(keep, fail);
  return (
    <div className="gl-ask" data-ask={ask.projectId}>
      <Icon name="circle-help" size={16} />
      <span className="gl-ask-words">{s.askStart(chief, ask.name)}</span>
      <span className="gl-ask-acts">
        <Button size={28} data-action="deny" onClick={() => answer(false)}>
          {s.deny}
        </Button>
        <Button size={28} variant="primary" data-action="allow" onClick={() => answer(true)}>
          {s.allow}
        </Button>
      </span>
    </div>
  );
}

export function GoalCard({
  item,
  fallback,
}: {
  readonly item: NoticeItem;
  readonly fallback: ReactNode;
}) {
  const s = useStrings(goalStrings);
  const state = useAgents();
  const goalId = item.notice.subject?.id ?? '';
  const goal = useGoal(goalId);
  const box = useRef<HTMLElement>(null);
  const [opened, setOpened] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const there = goal !== null;

  // While it is in sight, the chip over the message field that leads back to it is not drawn.
  useEffect(() => {
    const element = box.current;
    if (element === null || !there) return;
    const observer = new IntersectionObserver(([entry]) =>
      setOnScreen(goalId, entry?.isIntersecting === true),
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      setOnScreen(goalId, false);
    };
  }, [goalId, there]);

  if (goal === null) return fallback;
  const chief = agentOf(state, goal.agentId)?.name ?? '';
  const { done, total } = progressOf(goal);
  const running = goal.state === 'running';
  const words = !running
    ? goal.state === 'done'
      ? s.done
      : s.stopped
    : goal.reading
      ? s.reading
      : s.progress(done, total);
  const stop = () => host.call('goals.stop', { goalId }).then(keep, fail);
  const add = (text: string, to: OwnerChoice): Promise<unknown> =>
    host.call('goals.add', { goalId, text, to }).then((next) => {
      keep(next);
      setAdding(false);
    }, fail);
  return (
    <section
      ref={box}
      className="gl-card"
      aria-label={goal.title}
      data-goal={goal.id}
      data-state={goal.state}
    >
      <header className="gl-head">
        <h3 className="gl-name">{goal.title}</h3>
        <span
          className="gl-progress"
          role="status"
          data-tone={running && goal.reading ? 'busy' : undefined}
        >
          {goal.state === 'done' && <Icon name="check" size={14} />}
          {words}
        </span>
        {running && (
          <Menu
            align="end"
            trigger={
              <IconButton
                size={24}
                icon="ellipsis"
                label={s.moreActions}
                data-control="goal-menu"
              />
            }
          >
            <MenuItem icon="plus" onSelect={() => setAdding(true)}>
              {s.addTask}
            </MenuItem>
            <MenuItem icon="circle-stop" onSelect={() => void stop()}>
              {s.stopAll}
            </MenuItem>
          </Menu>
        )}
      </header>
      {goal.asks.map((ask) => (
        <AskToStart key={ask.projectId} goal={goal} chief={chief} ask={ask} />
      ))}
      <ul className="gl-tasks">
        {goal.tasks.map((task) => (
          <TaskRow
            key={task.number}
            goal={goal}
            task={task}
            open={opened === task.number}
            onOpen={(open) => setOpened(open ? task.number : null)}
          />
        ))}
      </ul>
      {goal.held !== null && (
        <div className="gl-ask" data-tone="bad">
          <Icon name="circle-alert" size={16} />
          <span className="gl-ask-words" title={goal.held.error ?? undefined}>
            {s.held(chief)}
          </span>
          <span className="gl-ask-acts">
            <Button
              size={28}
              variant="outline"
              data-action="read-again"
              onClick={() => host.call('goals.readAgain', { goalId }).then(keep, fail)}
            >
              {s.readAgain}
            </Button>
          </span>
        </div>
      )}
      {adding && <AddTask goal={goal} onAdd={add} onCancel={() => setAdding(false)} />}
    </section>
  );
}
