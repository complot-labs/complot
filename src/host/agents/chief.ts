import type { AgentStatus } from '../../shared/agents';

/**
 * An agent's state in a few words, for the chief of staff (written for the
 * model, in English, like the rest of its instructions and tool results).
 */
export function stateWords(status: AgentStatus | null): string {
  if (status === null) return 'unknown';
  switch (status.state) {
    case 'paused':
      return status.failed ? 'paused; its last turn failed' : 'paused';
    case 'waiting':
      return status.waitingFor === 'takeOver'
        ? 'waiting for the person to take over a page'
        : status.waitingFor === 'answer'
          ? 'waiting for the person to answer a question'
          : 'waiting for the person to approve something';
    case 'working':
      return status.activity === null ? 'working' : `working (${status.activity})`;
    case 'limited': {
      const limit =
        status.resetsAt === null
          ? 'at its plan limit'
          : `at its plan limit until ${new Date(status.resetsAt).toISOString()}`;
      return status.failed ? `${limit}; its last turn failed` : limit;
    }
    case 'failed':
      return status.error === null
        ? 'its last turn failed'
        : `its last turn failed: ${status.error}`;
    case 'doneUnread':
    case 'idle':
      return 'free';
  }
}
