/**
 * A message one agent sent another, in the sender's conversation: an event of
 * the same family as a task handed over, named for what it is. It says to
 * whom, the words, and then the reply when it comes (or why there is none).
 * It is never only a step folded among the others. The receiver's side reads
 * "From <sender>" above what was said.
 */
import type { ReactNode } from 'react';
import type { Item } from '../../../shared/sessions';
import { useStrings } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { AgentFace } from './AgentFace';
import { fitsTheEvent } from './chief/Notices';
import { chiefStrings } from './chief/strings';
import { Folded } from './Folded';
import { useReported, useRoom } from './room-context';
import { agentOf, useAgents } from './store';
import { openAt, useMessage } from './team';
import { plainLine } from './text';

type NoticeItem = Extract<Item, { kind: 'notice' }>;

export function MessageLine({
  item,
  fallback,
}: {
  readonly item: NoticeItem;
  readonly fallback: ReactNode;
}) {
  const s = useStrings(chiefStrings);
  const { agent } = useRoom();
  const state = useAgents();
  const id = item.notice.subject?.id ?? '';
  const message = useMessage(id, agent.id);
  // A reply that came back as a message of its own is read there, once.
  const answered = useReported(id);
  if (message === null) return <div className="ab-row ab-inset">{fallback}</div>;

  const other = agentOf(state, message.toAgentId);
  const name = other?.name ?? s.someone;
  const open = (): void => openAt(message.toAgentId, message.threadId, null);
  const waiting = message.state === 'delivering';
  const fits = fitsTheEvent(message.text);
  // The reply is read whole under the event, as it was written (a long one folds).
  const reply = message.reply?.trim() ?? '';
  return (
    <div
      className="ab-row ab-marker ch-deleg"
      data-message={message.id}
      data-state={message.state}
      data-side="from"
    >
      <button
        type="button"
        className="ab-marker-chip ch-deleg-chip"
        title={message.text}
        aria-label={s.openConversationOf(name)}
        onClick={open}
      >
        {other !== null && (
          <AgentFace
            agent={other}
            status={waiting ? state.statuses[other.id] : undefined}
            size={16}
            still={!waiting}
            hint={false}
          />
        )}
        <span className="ch-deleg-who">{s.messageTo(name)}</span>
        {fits && <span className="ch-deleg-task">{plainLine(message.text)}</span>}
      </button>
      {/* What was sent reads whole, as written; a long one folds with Show all. */}
      {!fits && (
        <div className="ab-marker-text ch-msg-words">
          <Folded text={message.text} />
        </div>
      )}
      {waiting && <span className="ab-marker-note">{s.messageWaiting}</span>}
      {message.state === 'replied' && (
        <>
          <button type="button" className="ch-deleg-end" data-action="open-reply" onClick={open}>
            <Icon name="reply" size={12} />
            <span>{s.delegationReplied(name)}</span>
          </button>
          {!answered && reply !== '' && (
            <div className="ab-marker-text ch-msg-reply">
              <Folded text={reply} />
            </div>
          )}
        </>
      )}
      {message.state === 'noReply' && <span className="ab-marker-note">{s.messageNoReply}</span>}
      {message.state === 'failed' && (
        <span className="ch-deleg-problem" data-tone="bad">
          {s.messageFailed(name)}
        </span>
      )}
      {message.state === 'refused' && <span className="ch-deleg-problem">{s.messageRefused}</span>}
    </div>
  );
}
