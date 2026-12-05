import type { AgentStatus } from '../../../shared/agents';
import type { AgentsStrings } from './strings';

/** What a working agent is doing, in a few words: the kind of action and its target. */
export function activityWords(status: AgentStatus, s: AgentsStrings): string {
  const target = status.activity ?? '';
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
