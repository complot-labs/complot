import type { Agent, AgentStatus } from '../../../shared/agents';
import type { Language } from '../../../shared/i18n';
import { clock } from './format';
import type { AgentsStrings } from './strings';
import { bareCall, browserAction, doingWords, ownCall } from './tool-words';

/** What a working agent is doing, in a few words: the kind of action and its target. */
export function activityWords(status: AgentStatus, s: AgentsStrings): string {
  const target = status.activity ?? '';
  // One of the app's own tools, named by its identifier: say what it is for instead.
  const own = ownCall(target) ?? bareCall(target);
  if (own !== null && (status.activityKind === 'browser' || status.activityKind === 'other')) {
    return doingWords(own, s);
  }
  // While it browses, a page names what the agent does on it by the tool's bare name.
  const action = status.activityKind === 'browser' ? browserAction(target) : null;
  if (action !== null) return doingWords(action, s);
  const of = (words: (target: string) => string): string =>
    target === '' ? s.actWorking : words(target);
  switch (status.activityKind) {
    case 'command':
      return of(s.actCommand);
    case 'edit':
      return of(s.actEdit);
    case 'read':
      return of(s.actRead);
    case 'search':
      return of(s.actSearch);
    case 'fetch':
      return of(s.actFetch);
    case 'browser':
      return of(s.actBrowser);
    case 'agent':
      return of(s.actAgent);
    case 'other':
      return of(s.actOther);
    case 'todo':
      return s.actTodo;
    case 'writing':
      return s.actWriting;
    case 'thinking':
      return s.actThinking;
    default:
      return s.actWorking;
  }
}

/** At rest: nothing to say about what the agent is doing, so a character says its role. */
export function isResting(status: AgentStatus | undefined): boolean {
  switch (status?.state) {
    case 'working':
    case 'waiting':
    case 'paused':
    case 'limited':
    case 'failed':
    case 'doneUnread':
      return false;
    default:
      return true;
  }
}

/**
 * When a character's hint speaks. A hint never repeats what stands beside the character:
 * `'state'` speaks only when there is a state to say (the role is written next to it, as in
 * a header), `false` never (a roster row writes both the role and the state).
 */
export type FaceHint = boolean | 'state';

/**
 * What a character says on hover, or nothing. `who` is the agent's name where none stands
 * beside the character (a room's members): the hint leads with it, and at rest says it alone.
 */
export function hintWords(
  agent: Pick<Agent, 'role'>,
  status: AgentStatus | undefined,
  s: AgentsStrings,
  language: Language,
  hint: FaceHint,
  who?: string,
): string {
  const resting = isResting(status);
  const silent = hint === false || (hint === 'state' && resting);
  const says = silent ? '' : faceLine(agent, status, s, language);
  if (who === undefined) return says;
  return resting || says === '' ? who : `${who} · ${says}`;
}

/** The one line a character shows on hover: what it is doing, what it waits for, or its role at rest. */
export function faceLine(
  agent: Pick<Agent, 'role'>,
  status: AgentStatus | undefined,
  s: AgentsStrings,
  language: Language,
): string {
  switch (status?.state) {
    case 'working':
      return activityWords(status, s);
    case 'waiting':
      return status.waitingFor === 'takeOver'
        ? s.faceWaitsTakeOver
        : status.waitingFor === 'review'
          ? s.faceWaitsReview
          : s.faceWaitsAnswer;
    case 'paused':
      return s.statePaused;
    case 'limited':
      return status.resetsAt === null
        ? s.faceSleeping
        : s.faceSleepingUntil(clock(status.resetsAt, language));
    case 'failed':
      return status.error ?? s.stateFailed;
    case 'doneUnread':
      return s.faceDone;
    default:
      return agent.role;
  }
}
