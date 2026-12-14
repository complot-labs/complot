/**
 * What the team says in the chief of staff's own conversation, beside its task
 * cards: the news it was woken for (an agent waits on the person, reached its
 * limit), in the person's words, once. A task's answer or failure is not said
 * again there: its card holds the state and the first lines of the answer.
 * In the agent's conversation, a question the chief answered says who did.
 */
import { type AgentQuestion, answeringAgent } from '../../../../shared/agents';
import type { Item } from '../../../../shared/sessions';
import { useStrings } from '../../../lib/i18n';
import { AgentFace } from '../AgentFace';
import { TriggerLine } from '../reading/Lines';
import { agentOf, useAgents } from '../store';
import { openAt } from '../team';
import { chiefStrings } from './strings';

export { answeredByChief, chiefDraws } from './team-model';

type UserItem = Extract<Item, { kind: 'user' }>;

/**
 * What woke the chief, in the room's marker form: the face of the agent it names, who needs
 * the person, the time. What it asks is on the task's card right there, never said again here.
 * News gathered into one wake: the first line, how many more, and all of them behind it.
 */
export function NewsLine({ row }: { readonly row: { readonly item: UserItem } }) {
  const s = useStrings(chiefStrings);
  const state = useAgents();
  const origin = row.item.origin;
  if (origin?.kind !== 'agent') return null;
  const agent = agentOf(state, origin.agentId);
  const lines = (origin.said ?? '').split('\n').filter((line) => line.trim() !== '');
  const about = origin.about ?? null;
  const delegationId = about?.kind === 'delegation' ? about.id : null;
  const first = lines[0] ?? '';
  const more = lines.length - 1;
  return (
    <TriggerLine
      glyph={
        agent === null ? 'circle-user' : <AgentFace agent={agent} size={16} still hint={false} />
      }
      name={first}
      what={more > 0 ? s.newsMore(more) : null}
      at={row.item.at}
      said={more > 0 ? lines.join('\n') : null}
      open={{
        label: s.openConversationOf(agent?.name ?? origin.name),
        run: () => openAt(origin.agentId, null, null),
      }}
      openKey={`news:${row.item.id}`}
      marker="news"
      data={{ 'data-news': delegationId ?? '' }}
    />
  );
}

/**
 * Who answered a question the chief of staff answered for the person, as the settled ask's own
 * word ("Answered by Vera"): one row says the question, the answer and who gave it.
 */
export function useAnsweredBy(question: AgentQuestion | undefined): string | null {
  const s = useStrings(chiefStrings);
  const state = useAgents();
  const by = answeringAgent(question);
  if (by === null) return null;
  return s.answeredFor(agentOf(state, by)?.name ?? s.someone);
}
