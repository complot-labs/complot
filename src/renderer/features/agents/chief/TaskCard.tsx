/**
 * A task the chief of staff handed out, as one card in its conversation that stays current:
 * the agent's face moving with its state, its state in the kit's badge, the task, and the
 * time. Each follow-up adds its round to the same card. Answered, the card holds the latest
 * answer; an earlier one stays behind its round. What the person can do about the task is on
 * the card: answer or review what the agent asks, open a failure, resume an agent that was
 * paused. A click anywhere else opens the agent's conversation at that work.
 */
import { type ReactNode, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { AgentQuestion, AgentStatus, Delegation } from '../../../../shared/agents';
import type { Language } from '../../../../shared/i18n';
import { withoutFinalPeriod } from '../../../../shared/wording';
import { host } from '../../../lib/host';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { Badge, type Tone } from '../../../ui/Badge';
import { Button } from '../../../ui/Button';
import type { IconName } from '../../../ui/Icon';
import { Menu, MenuItem } from '../../../ui/Menu';
import { formatReset } from '../../thread/format';
import { AgentFace } from '../AgentFace';
import { fail, setPaused } from '../actions';
import { activityWords } from '../activity';
import { Folded } from '../Folded';
import { clock } from '../format';
import { goalStrings } from '../goals/strings';
import { readingStrings } from '../reading/strings';
import { agentOf, useAgents } from '../store';
import { type AgentsStrings, agentsStrings } from '../strings';
import { openAsk, openAt, teamStore } from '../team';
import { plainLine } from '../text';
import { failureWords, refusalWords } from './refusal';
import { type ChiefStrings, chiefStrings } from './strings';
import { chainOf, lifeOf, roundsOf, type TaskLife } from './team-model';

/** Where it stands, in the kit's badge: one tone a state, read at a glance. */
function stateOf(
  life: TaskLife,
  status: AgentStatus | undefined,
  s: ChiefStrings,
  a: AgentsStrings,
): { readonly tone: Tone; readonly icon?: IconName; readonly words: string } {
  switch (life) {
    case 'sent':
      return { tone: 'neutral', words: s.taskSent };
    case 'working':
      return { tone: 'busy', words: s.taskWorking };
    case 'waiting':
      // One word a state everywhere: the roster's and the header's.
      return {
        tone: 'warn',
        words:
          status?.waitingFor === 'review'
            ? a.asksReview
            : status?.waitingFor === 'takeOver'
              ? a.asksTakeOver
              : a.asksAnswer,
      };
    case 'limited':
      return { tone: 'warn', words: s.taskLimited };
    case 'answered':
    case 'done':
      return { tone: 'neutral', icon: 'check', words: s.taskDone };
    case 'failed':
      return { tone: 'bad', words: s.taskFailed };
    default:
      return { tone: 'neutral', words: s.delegationRefused };
  }
}

/** What the agent is doing now, in its own conversation's words; what it asks; why it stopped. */
function nowLine(
  life: TaskLife,
  last: Delegation,
  status: AgentStatus | undefined,
  questions: Readonly<Record<string, AgentQuestion>>,
  name: string,
  s: ChiefStrings,
  a: AgentsStrings,
  language: Language,
): string | null {
  switch (life) {
    case 'working':
      // Busy with this task's conversation: what it does there.
      return status?.state === 'working' && status.threadId === last.toThreadId
        ? activityWords(status, a)
        : null;
    case 'waiting': {
      // What it asks; the badge says it waits for the person.
      const question = status?.questionId == null ? undefined : questions[status.questionId];
      return question?.text ?? null;
    }
    case 'limited':
      return status?.resetsAt == null
        ? null
        : s.taskResets(formatReset(status.resetsAt, Date.now(), language));
    case 'failed': {
      const why = failureWords(last, s);
      return why === null ? null : withoutFinalPeriod(plainLine(why));
    }
    case 'refused':
      return refusalWords(last, name, s, (at) => formatReset(at, Date.now(), language), false);
    default:
      return null;
  }
}

/** Text cut at a few lines, with a way to read all of it on the card. */
/** A task as it was written, line by line: each line plain, no line run into the next. */
function taskLines(task: string): string {
  return task
    .split(/\r?\n/)
    .map(plainLine)
    .filter((line) => line !== '')
    .join('\n');
}

function Clamp({ className, children }: { readonly className: string; readonly children: string }) {
  const r = useStrings(readingStrings);
  const box = useRef<HTMLSpanElement>(null);
  const [whole, setWhole] = useState(false);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const element = box.current;
    if (element === null || whole) return;
    const measure = (): void => setCut(element.scrollHeight > element.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [whole]);
  return (
    <>
      <span ref={box} className={className} data-whole={whole ? '' : undefined}>
        {children}
      </span>
      {(cut || whole) && (
        <button type="button" className="ch-task-toggle" onClick={() => setWhole(!whole)}>
          {whole ? r.showLess : r.showAll}
        </button>
      )}
    </>
  );
}

/** What takes a press of its own inside an answer. */
const CONTROLS = 'a, button, input, summary, video, audio';

/**
 * What came back, whole and formatted as it was written: a table stays a table. A press on its
 * words goes through to the card (`chief.css`); a table and code take the pointer, to scroll and
 * to be selected, so a press on them opens the card from here.
 */
function Answer({ text, onOpen }: { readonly text: string; readonly onOpen: () => void }) {
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: the card's own button is the keyboard's way to the same place
    <div
      className="ch-task-answer"
      onClick={(event) => {
        if ((event.target as Element).closest(CONTROLS) !== null) return;
        if (window.getSelection()?.isCollapsed === false) return;
        onOpen();
      }}
    >
      <Folded text={text} />
    </div>
  );
}

/** An answer behind its round, opened on demand. */
function Earlier({ answer, onOpen }: { readonly answer: string; readonly onOpen: () => void }) {
  const s = useStrings(chiefStrings);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="ch-task-toggle"
        aria-expanded={open}
        data-earlier=""
        onClick={() => setOpen(!open)}
      >
        {s.taskEarlier}
      </button>
      {open && <Answer text={answer} onOpen={onOpen} />}
    </>
  );
}

export function TaskCard({ root }: { readonly root: Delegation }) {
  const s = useStrings(chiefStrings);
  const a = useStrings(agentsStrings);
  const g = useStrings(goalStrings);
  const language = useLanguage();
  const state = useAgents();
  const delegations = useDelegations();
  const chain = chainOf(root, delegations);
  const last = chain.at(-1) ?? root;
  const agent = agentOf(state, root.toAgentId);
  const name = agent?.name || root.toName || s.someone;
  const status = agent === null ? undefined : state.statuses[agent.id];
  const life = lifeOf(chain, status);
  const live = life === 'working' || life === 'waiting';
  const badge = stateOf(life, status, s, a);
  const now = nowLine(life, last, status, state.questions, name, s, a, language);
  const ended = last.endedAt ?? last.updatedAt;
  // When the round started while it runs; when it ended once it has.
  const time = clock(live || life === 'sent' ? last.createdAt : ended, language);
  const rounds = roundsOf(chain, life);
  const open = (): void => {
    // Where the agent took the latest round; at its answer once there is one.
    if (last.toTurnId !== null && !live && life !== 'sent') {
      openAt(last.toAgentId, last.toThreadId, null, last.toTurnId);
    } else {
      openAt(last.toAgentId, last.toThreadId, last.toItemId);
    }
  };

  // The one thing the person can do about it, where the task is.
  let action: ReactNode = null;
  if (life === 'waiting' && agent !== null) {
    const question = status?.questionId == null ? undefined : state.questions[status.questionId];
    const where = question?.threadId ?? last.toThreadId;
    const verb =
      status?.waitingFor === 'review'
        ? a.verbReview
        : status?.waitingFor === 'takeOver'
          ? a.verbTakeOver
          : a.verbAnswer;
    if (where !== null) {
      action = (
        <Button
          size={28}
          variant="primary"
          data-action="answer-task"
          onClick={() => openAsk(agent.id, where, status?.questionId ?? null)}
        >
          {verb}
        </Button>
      );
    }
  } else if (life === 'failed') {
    const again = (to: string | null) =>
      host.call('agents.taskAgain', { id: last.id, to }).catch(fail);
    const others = state.agents.filter((entry) => !entry.primary && entry.id !== last.toAgentId);
    action = (
      <>
        {agent !== null && (
          <Button size={28} variant="outline" data-action="retry-task" onClick={() => again(null)}>
            {s.taskRetry}
          </Button>
        )}
        {others.length > 0 && (
          <Menu
            trigger={
              <Button size={28} iconEnd="chevron-down" data-action="give-task">
                {g.give}
              </Button>
            }
          >
            {others.map((entry) => (
              <MenuItem
                key={entry.id}
                leading={<AgentFace agent={entry} size={16} still hint={false} />}
                onSelect={() => void again(entry.id)}
              >
                {entry.name}
              </MenuItem>
            ))}
          </Menu>
        )}
        {last.toThreadId !== null && (
          <Button size={28} iconEnd="arrow-up-right" data-action="open-task" onClick={open}>
            {s.taskOpenWork}
          </Button>
        )}
      </>
    );
  } else if (life === 'refused' && last.reason === 'paused' && agent?.paused === true) {
    action = (
      <Button size={28} data-action="resume-task" onClick={() => void setPaused(agent, false)}>
        {s.taskResume(name)}
      </Button>
    );
  }

  return (
    <div className="ch-task" data-delegation={root.id} data-side="from" data-state={life}>
      {/* The card opens the agent's conversation at this work; its controls sit above this. */}
      <button
        type="button"
        className="ch-task-hit"
        title={root.task}
        aria-label={s.taskOpen(name)}
        onClick={open}
      />
      <span className="ch-task-face">
        {agent !== null && (
          <AgentFace
            agent={agent}
            status={live ? status : undefined}
            size={24}
            still={!live}
            hint={false}
          />
        )}
      </span>
      <span className="ch-task-body">
        <span className="ch-task-head">
          <span className="ch-task-name">{name}</span>
          <span className="ch-task-state" data-tone={badge.tone}>
            <Badge tone={badge.tone} {...(badge.icon === undefined ? {} : { icon: badge.icon })}>
              {badge.words}
            </Badge>
          </span>
          <span className="ch-task-time">{time}</span>
        </span>
        {rounds.map(({ round, answer, folded }, index) => (
          <span key={round.id} className="ch-task-round" data-round={round.id}>
            {index === 0 ? (
              <Clamp className="ch-task-line">{taskLines(round.task)}</Clamp>
            ) : (
              <span className="ch-task-more">
                <span className="ch-task-more-kind">{s.taskFollowUp}</span>
                <Clamp className="ch-task-more-text">{taskLines(round.task)}</Clamp>
              </span>
            )}
            {answer !== null &&
              (folded ? (
                <Earlier answer={answer} onOpen={open} />
              ) : (
                <Answer text={answer} onOpen={open} />
              ))}
          </span>
        ))}
        {now !== null && now !== '' && (
          <span className="ch-task-now" data-tone={badge.tone}>
            {now}
          </span>
        )}
        {action !== null && <span className="ch-task-actions">{action}</span>}
      </span>
    </div>
  );
}

function useDelegations(): Readonly<Record<string, Delegation>> {
  return useSyncExternalStore(teamStore.subscribe, () => teamStore.get().delegations);
}
