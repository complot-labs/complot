/**
 * A task the chief of staff handed out, as one card in its conversation that
 * stays current: the agent's face moving with its state, the task in one
 * line, what the agent is doing now in its own conversation's words, and the
 * time. Answered, it holds the first lines of the answer; a follow-up adds a
 * line to the same card. A click opens the agent's conversation at that work.
 */
import { useSyncExternalStore } from 'react';
import type { AgentQuestion, AgentStatus, Delegation } from '../../../../shared/agents';
import type { Language } from '../../../../shared/i18n';
import { withoutFinalPeriod } from '../../../../shared/wording';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { formatReset } from '../../thread/format';
import { AgentFace } from '../AgentFace';
import { activityWords } from '../activity';
import { clock } from '../format';
import { agentOf, useAgents } from '../store';
import { type AgentsStrings, agentsStrings } from '../strings';
import { openAt, teamStore } from '../team';
import { plainLine } from '../text';
import { failureWords, refusalWords } from './refusal';
import { type ChiefStrings, chiefStrings } from './strings';
import { chainOf, lifeOf, type TaskLife } from './team-model';

const STATE_WORDS: Readonly<Record<TaskLife, keyof ChiefStrings>> = {
  sent: 'taskSent',
  working: 'taskWorking',
  waiting: 'taskWaiting',
  limited: 'taskLimited',
  answered: 'taskAnswered',
  done: 'taskDone',
  failed: 'taskFailed',
  refused: 'delegationRefused',
};

/** The one tone of the state word: the person's part is warm, a failure is said as failures are. */
const TONES: Readonly<Partial<Record<TaskLife, 'needs' | 'bad' | 'caution'>>> = {
  waiting: 'needs',
  failed: 'bad',
  refused: 'caution',
  limited: 'caution',
};

/** What the agent is doing now, in its own conversation's words; what it waits on; why it stopped. */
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
      const question = status?.questionId == null ? undefined : questions[status.questionId];
      if (question !== undefined) return question.text;
      return status?.waitingFor === 'review' ? a.asksReview : a.asksAnswer;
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
      return refusalWords(last, name, s, (at) => formatReset(at, Date.now(), language));
    default:
      return null;
  }
}

/** The task in one line: its first line, the rest one click away (and in the tooltip). */
function headline(task: string): string {
  return plainLine(task.split(/\r?\n/).find((line) => line.trim() !== '') ?? task);
}

export function TaskCard({ root }: { readonly root: Delegation }) {
  const s = useStrings(chiefStrings);
  const a = useStrings(agentsStrings);
  const language = useLanguage();
  const state = useAgents();
  const delegations = useDelegations();
  const chain = chainOf(root, delegations);
  const last = chain.at(-1) ?? root;
  const agent = agentOf(state, root.toAgentId);
  const name = agent?.name ?? root.toName;
  const status = agent === null ? undefined : state.statuses[agent.id];
  const life = lifeOf(chain, status);
  const live = life === 'working' || life === 'waiting';
  const now = nowLine(life, last, status, state.questions, name || s.someone, s, a, language);
  const ended = last.endedAt ?? last.updatedAt;
  // When the round started while it runs; when it ended once it has.
  const time = clock(live || life === 'sent' ? last.createdAt : ended, language);
  // The latest answer: the follow-up's once it has one, else the task's.
  const answered = [...chain].reverse().find((round) => (round.reply ?? '').trim() !== '');
  const answer = life === 'failed' || answered === undefined ? null : answered.reply;
  const open = (): void => {
    // Where the agent took the latest round; at its answer once there is one.
    if (last.toTurnId !== null && !live && life !== 'sent') {
      openAt(last.toAgentId, last.toThreadId, null, last.toTurnId);
    } else {
      openAt(last.toAgentId, last.toThreadId, last.toItemId);
    }
  };
  return (
    <div
      className="ab-row ch-task-row"
      data-delegation={root.id}
      data-side="from"
      data-state={life}
    >
      <button
        type="button"
        className="ch-task"
        title={root.task}
        aria-label={s.taskOpen(name || s.someone)}
        onClick={open}
      >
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
            <span className="ch-task-name">{name || s.someone}</span>
            <span className="ch-task-state" data-tone={TONES[life]}>
              {s[STATE_WORDS[life]] as string}
            </span>
            <span className="ch-task-time">{time}</span>
          </span>
          <span className="ch-task-line">{headline(root.task)}</span>
          {chain.slice(1).map((round) => (
            <span key={round.id} className="ch-task-more" data-delegation={round.id}>
              <span className="ch-task-more-kind">{s.taskFollowUp}</span>
              <span className="ch-task-more-text">{headline(round.task)}</span>
            </span>
          ))}
          {now !== null && now !== '' && (
            <span className="ch-task-now" data-tone={TONES[life]}>
              {now}
            </span>
          )}
          {answer !== null && answer !== undefined && (
            <span className="ch-task-answer">{plainLine(answer)}</span>
          )}
        </span>
      </button>
    </div>
  );
}

function useDelegations(): Readonly<Record<string, Delegation>> {
  return useSyncExternalStore(teamStore.subscribe, () => teamStore.get().delegations);
}
