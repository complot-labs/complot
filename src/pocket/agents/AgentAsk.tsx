import { useAgents } from '../../renderer/features/agents/store';
import { plainLine } from '../../renderer/features/agents/text';
import { useThreadItems } from '../../renderer/features/thread/items';
import { useStrings } from '../../renderer/lib/i18n';
import { Skeleton } from '../../renderer/ui/Skeleton';
import type { AgentQuestion, AttentionItem } from '../../shared/agents';
import { type PersonRequest, type RequestAnswer, requestStands } from '../../shared/sessions';
import { openQuestion } from '../data';
import { host } from '../host';
import { open } from '../nav';
import { Ask } from '../parts/Ask';
import { Wide } from '../parts/bits';
import { answerRequest, settleRequest } from '../parts/Room';
import { sayWhy } from '../parts/toast';
import { useOpen } from '../road/watch';
import { pocketStrings } from '../strings';

const ANSWER = 'answer';

/** A question that outlived the call that asked it, as the card any question is. */
export function asRequest(question: AgentQuestion): PersonRequest {
  if (question.request != null) return { ...question.request, state: 'pending' };
  return {
    id: question.id,
    type: 'question',
    title: question.text,
    detail: null,
    questions: [
      {
        id: ANSWER,
        prompt: question.text,
        options: question.options.map((label, index) => ({ id: String(index), label, hint: null })),
        multiple: false,
        allowText: question.allowText || question.options.length === 0,
      },
    ],
    choices: [],
    state: 'pending',
    answeredWith: null,
  };
}

/** What was answered, in the words the agent hears: the option's own, or the ones typed. */
export function wordsOf(question: AgentQuestion, answer: RequestAnswer): string {
  const picked = answer.picks[ANSWER]?.[0];
  if (picked !== undefined) return question.options[Number(picked)] ?? '';
  return answer.texts?.[ANSWER] ?? answer.text ?? '';
}

export function answerQuestion(question: AgentQuestion, answer: RequestAnswer): void {
  const { id } = question;
  const call =
    question.kind === 'approval' && answer.choiceId !== null
      ? host.call('agents.answerAsk', { id, choiceId: answer.choiceId, note: null, via: 'press' })
      : host.call('agents.answerQuestion', { id, answer: wordsOf(question, answer), via: 'press' });
  call.catch(sayWhy);
}

/** What an agent waits for, answered here; what only its own screen can do leads there. */
export function AgentAsk({
  item,
  onAnswered,
}: {
  readonly item: AttentionItem;
  readonly onAnswered: () => void;
}) {
  const s = useStrings(pocketStrings);
  const { questions } = useAgents();
  const { items, loaded } = useThreadItems(item.threadId);
  useOpen('thread', item.threadId, 1);
  const { threadId } = item;
  const found = items.findLast(
    (one) =>
      one.kind === 'request' &&
      requestStands(one.request) &&
      (one.id === item.itemId || one.request.id === item.subjectId),
  );
  if (found?.kind === 'request' && threadId !== null) {
    const { request } = found;
    return (
      <Ask
        key={request.id}
        request={request}
        onAnswer={(answer) => {
          onAnswered();
          answerRequest(threadId, request.id, answer);
        }}
        onSettle={(act, answer) => {
          onAnswered();
          settleRequest(threadId, request.id, act, answer);
        }}
      />
    );
  }
  const question = questions[item.subjectId];
  if (openQuestion(question) && (item.kind === 'question' || item.kind === 'approval')) {
    return (
      <Ask
        key={question.id}
        request={asRequest(question)}
        onAnswer={(answer) => {
          onAnswered();
          answerQuestion(question, answer);
        }}
      />
    );
  }
  // What it asks is on its way: its words are here already, its choices in a moment.
  const asks = item.kind === 'question' || item.kind === 'approval';
  return (
    <div className="pk-ask">
      <p className="pk-ask-title">{plainLine(item.text)}</p>
      <div className="pk-options">
        {asks && !loaded ? (
          <Skeleton height="var(--pk-button)" />
        ) : (
          <Wide
            onPress={() =>
              open({ at: item.kind === 'takeOver' ? 'browser' : 'agent', id: item.agentId })
            }
          >
            {s.openIt}
          </Wide>
        )}
      </div>
    </div>
  );
}
