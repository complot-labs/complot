/** One thread of Code an agent started outside a plan, where it started it: how it stands. */
import type { ReactNode } from 'react';
import type { Item } from '../../../../shared/sessions';
import { useStrings } from '../../../lib/i18n';
import { Badge, type Tone } from '../../../ui/Badge';
import { Button } from '../../../ui/Button';
import { Icon } from '../../../ui/Icon';
import { openThing } from '../../notify/seams';
import { agentsStrings } from '../strings';
import { plainLine } from '../text';
import { useStarted } from './store';
import { goalStrings } from './strings';
import { CodeFacts } from './TaskDetails';

type NoticeItem = Extract<Item, { kind: 'notice' }>;

export function CodeWorkCard({
  item,
  fallback,
}: {
  readonly item: NoticeItem;
  readonly fallback: ReactNode;
}) {
  const s = useStrings(goalStrings);
  const a = useStrings(agentsStrings);
  const work = useStarted(item.notice.subject?.id ?? null);
  if (work === null) return fallback;
  const waits = work.hold?.kind === 'person' ? work.hold : null;
  const [tone, words]: readonly [Tone, string] =
    waits !== null
      ? ['warn', waits.verb === 'answer' ? a.asksAnswer : a.asksReview]
      : work.state === 'failed'
        ? ['bad', s.failed]
        : work.state === 'answered'
          ? ['neutral', s.done]
          : work.state === 'stopped'
            ? ['neutral', s.stopped]
            : ['busy', work.hold?.kind === 'checks' ? s.checks : s.working];
  const open = (): void => openThing({ kind: 'thread', threadId: work.threadId });
  return (
    <div className="ch-task" data-code-work={work.threadId} data-state={work.state}>
      <button type="button" className="ch-task-hit" aria-label={s.open} onClick={open} />
      <span className="ch-task-face gl-code-glyph">
        <Icon name="git-branch" size={16} />
      </span>
      <span className="ch-task-body">
        <span className="ch-task-head">
          <span className="ch-task-name">{work.projectName}</span>
          <span className="ch-task-state" data-tone={tone}>
            <Badge tone={tone} {...(work.state === 'answered' ? { icon: 'check' as const } : {})}>
              {words}
            </Badge>
          </span>
        </span>
        <span className="ch-task-line">{work.title}</span>
        {work.error !== null && (
          <span className="ch-task-now" data-tone="bad">
            {plainLine(work.error)}
          </span>
        )}
        {work.code !== null && <CodeFacts code={work.code} />}
        {waits !== null && (
          <span className="ch-task-actions">
            <Button size={28} variant="primary" data-action="answer-task" onClick={open}>
              {waits.verb === 'answer' ? a.verbAnswer : a.verbReview}
            </Button>
          </span>
        )}
      </span>
    </div>
  );
}
