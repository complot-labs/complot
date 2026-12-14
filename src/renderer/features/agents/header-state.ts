/**
 * The state written beside an agent's name in the header of its conversation:
 * what it is doing in one or two words, in the state's color. An agent at rest
 * (idle, or done and read) has nothing to say there, so nothing is drawn. Nor
 * while the person holds one of its pages: its turn waits on them, and what
 * says so (the page's pill, the line under the conversation) is the one state.
 */
import type { AgentStatus } from '../../../shared/agents';
import type { Language } from '../../../shared/i18n';
import type { Tone } from '../../ui/Badge';
import { clock } from './format';
import type { AgentsStrings } from './strings';

export interface HeaderState {
  readonly tone: Tone;
  readonly words: string;
}

export function headerState(
  status: AgentStatus | undefined,
  s: AgentsStrings,
  language: Language,
  held = false,
): HeaderState | null {
  if (held && (status?.state === 'working' || status?.state === 'waiting')) return null;
  switch (status?.state) {
    case 'working':
      return { tone: 'busy', words: s.stateWorking };
    // One word per state everywhere: what it waits for, as its card and its row say it.
    case 'waiting':
      return {
        tone: 'warn',
        words:
          status.waitingFor === 'answer'
            ? s.asksAnswer
            : status.waitingFor === 'review'
              ? s.asksReview
              : status.waitingFor === 'takeOver'
                ? s.asksTakeOver
                : s.stateWaiting,
      };
    // A pause and a plan limit stand in front of a failed turn and say it too, in red.
    case 'paused':
      return status.failed
        ? { tone: 'bad', words: s.andFailed(s.statePaused) }
        : { tone: 'neutral', words: s.statePaused };
    case 'limited': {
      const limit =
        status.resetsAt === null
          ? s.stateLimited
          : s.stateLimitedUntil(clock(status.resetsAt, language));
      return status.failed
        ? { tone: 'bad', words: s.andFailed(limit) }
        : { tone: 'warn', words: limit };
    }
    case 'failed':
      return { tone: 'bad', words: s.stateFailed };
    default:
      return null;
  }
}
