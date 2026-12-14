/**
 * What the team says in the chief of staff's own conversation, beside its task
 * cards: the news it was woken for (an agent waits on the person, reached its
 * limit), in the person's words, once. A task's answer or failure is not said
 * again there: its card holds the state and the first lines of the answer.
 * In the agent's conversation, a question the chief answered says who did.
 */
import type { AgentQuestion } from '../../../../shared/agents';
import type { Item } from '../../../../shared/sessions';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { AgentFace } from '../AgentFace';
import { clock } from '../format';
import { agentOf, useAgents } from '../store';
import { openAt } from '../team';
import { chiefStrings } from './strings';

export { answeredByChief, chiefDraws } from './team-model';

type UserItem = Extract<Item, { kind: 'user' }>;

/** What woke the chief: one line a thing, under the face of the agent it names first. */
export function NewsLine({ row }: { readonly row: { readonly item: UserItem } }) {
  const s = useStrings(chiefStrings);
  const language = useLanguage();
  const state = useAgents();
  const origin = row.item.origin;
  if (origin?.kind !== 'agent') return null;
  const agent = agentOf(state, origin.agentId);
  const lines = (origin.said ?? '').split('\n').filter((line) => line.trim() !== '');
  const about = origin.about ?? null;
  const delegationId = about?.kind === 'delegation' ? about.id : null;
  return (
    <div className="ab-row ch-news" data-news={delegationId ?? ''}>
      <button
        type="button"
        className="ch-news-head"
        onClick={() => openAt(origin.agentId, null, null)}
      >
        {agent !== null && <AgentFace agent={agent} size={16} still hint={false} />}
        <span className="ch-news-from">{s.newsFrom}</span>
        <time className="ch-news-time" dateTime={new Date(row.item.at).toISOString()}>
          {clock(row.item.at, language)}
        </time>
      </button>
      <ul className="ch-news-lines">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
}

/** Under a question the chief answered for the person: who answered. */
export function AnsweredFor({ question }: { readonly question: AgentQuestion | undefined }) {
  const s = useStrings(chiefStrings);
  const state = useAgents();
  const by = question?.answeredBy ?? null;
  if (by === null) return null;
  const name = agentOf(state, by)?.name ?? s.someone;
  return (
    <p className="ch-answered-for" data-answered-by={by}>
      {s.answeredFor(name)}
    </p>
  );
}
