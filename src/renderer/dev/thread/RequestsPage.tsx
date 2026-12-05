import { type ReactNode, useState } from 'react';
import type { PersonRequest, RequestAnswer } from '../../../shared/sessions';
import { RequestCard, ThreadScope } from '../../features/thread';
import { Button } from '../../ui/Button';
import {
  approval,
  decision,
  editApproval,
  planReview,
  question,
  questions,
  secret,
  settled,
} from './fixtures';
import { Bar, Stage, useActionLog, useStageWidth } from './parts';

const WAITING: readonly { readonly label: string; readonly request: PersonRequest }[] = [
  { label: 'Approval: allow, always allow, deny', request: approval('r-approval', 'git status') },
  {
    label: 'Approval with no "deny": Esc takes the choice the tool marked as the way out',
    request: decision('r-decision', 'npm run dev'),
  },
  { label: 'Approval of an edit', request: editApproval('r-edit') },
  { label: 'Question: options and an answer of one\u2019s own', request: question('r-question') },
  { label: 'Several questions, one of them multiple choice', request: questions('r-questions') },
  { label: 'A secret: masked, never kept', request: secret('r-secret') },
  { label: 'Plan review', request: planReview('r-plan') },
];

const SETTLED: readonly PersonRequest[] = [
  settled(approval('s-allowed', 'git status'), 'allow'),
  settled(approval('s-always', 'npm test'), 'always'),
  settled(approval('s-denied', 'git push --force'), 'deny'),
  settled(decision('s-session', 'npm run dev'), 'acceptForSession'),
  settled(question('s-answered'), 'Blue'),
  settled(secret('s-secret'), null),
  settled(planReview('s-plan'), 'allow'),
  settled(approval('s-cancelled', 'npm run build'), null, 'cancelled'),
];

/** What the engine would store for an answer: a choice id, or the words of the answer. */
function answeredWith(request: PersonRequest, answer: RequestAnswer): string | null {
  if (answer.choiceId !== null) return answer.choiceId;
  if (request.questions.some((entry) => entry.secret === true)) return null;
  const parts: string[] = [];
  for (const entry of request.questions) {
    for (const id of answer.picks[entry.id] ?? []) {
      parts.push(entry.options.find((option) => option.id === id)?.label ?? id);
    }
    const typed = answer.texts?.[entry.id];
    if (typed !== undefined && typed !== '') parts.push(typed);
  }
  return parts.join(', ');
}

function Block({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="mx-auto flex w-full max-w-column flex-col gap-8">
      <h2 className="text-meta text-ink-3">{title}</h2>
      {children}
    </section>
  );
}

/** Every kind of request, waiting and settled. The card under the pointer takes the keys. */
export function ThreadRequests() {
  const [width, setWidth] = useStageWidth();
  const [answers, setAnswers] = useState<Readonly<Record<string, PersonRequest>>>({});
  const [keys, setKeys] = useState<string | null>(null);
  const { actions, last, say } = useActionLog();

  return (
    <div className="flex min-h-full flex-col">
      <Bar title="Thread · Requests" width={width} onWidth={setWidth} note={last}>
        <Button size={24} onClick={() => setAnswers({})}>
          Reset
        </Button>
      </Bar>
      <Stage width={width}>
        <ThreadScope {...actions} className="flex flex-col gap-32 px-24 py-24 @max-compact:px-16">
          {WAITING.map(({ label, request }) => {
            const current = answers[request.id] ?? request;
            return (
              <Block key={request.id} title={label}>
                {/* biome-ignore lint/a11y/noStaticElementInteractions: only tracks which specimen the pointer is on */}
                <div
                  data-request={request.id}
                  onPointerEnter={() => setKeys(request.id)}
                  onFocus={() => setKeys(request.id)}
                >
                  <RequestCard
                    request={current}
                    keyboard={keys === request.id}
                    onAnswer={(answer) => {
                      // A typed answer may be a secret: the log names the request, not the answer.
                      say(`onAnswer ${request.id} ${answer.choiceId ?? 'answered'}`);
                      setAnswers((all) => ({
                        ...all,
                        [request.id]: settled(request, answeredWith(request, answer)),
                      }));
                    }}
                  />
                </div>
              </Block>
            );
          })}
          <Block title="Settled: one quiet line each">
            <div className="flex min-w-0 flex-col">
              {SETTLED.map((request) => (
                <RequestCard key={request.id} request={request} />
              ))}
            </div>
          </Block>
        </ThreadScope>
      </Stage>
    </div>
  );
}
