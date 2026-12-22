/** A task of a plan, opened: what was asked, what came of it, and what the person can change. */
import { useState } from 'react';
import type { CodeResult, Goal, GoalTask, TaskChange, TaskTry } from '../../../../shared/goals';
import { withoutFinalPeriod } from '../../../../shared/wording';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { Icon } from '../../../ui/Icon';
import { Menu } from '../../../ui/Menu';
import { MINUS } from '../../thread/format';
import { fail } from '../actions';
import { Folded } from '../Folded';
import { plainLine } from '../text';
import { OwnerItems } from './OwnerItems';
import { openTaskWork } from './open-work';
import { keep } from './store';
import { type GoalStrings, goalStrings } from './strings';
import { WordField } from './WordField';

/** What a thread of Code made, read from git, the checks and the code host: one line of facts. */
export function CodeFacts({ code }: { readonly code: CodeResult }) {
  const s = useStrings(goalStrings);
  const { checks, pullRequest } = code;
  return (
    <p className="gl-facts">
      {code.files === 0 ? (
        <span>{s.noFiles}</span>
      ) : (
        <span title={code.paths.join('\n')}>
          {s.files(code.files)}
          {code.added > 0 && <span className="gl-added">{` +${code.added}`}</span>}
          {code.removed > 0 && <span className="gl-removed">{` ${MINUS}${code.removed}`}</span>}
        </span>
      )}
      {checks !== null && (
        <span
          data-tone={checks.failed.length > 0 ? 'bad' : undefined}
          title={(checks.failed.length > 0 ? checks.failed : checks.passed).join(', ')}
        >
          {checks.failed.length > 0 ? s.checksFailed : s.checksPassed}
        </span>
      )}
      {pullRequest !== null && (
        <a href={pullRequest.url} target="_blank" rel="noreferrer noopener" className="gl-pull">
          <Icon name="git-pull-request" size={14} />
          {pullRequest.title ?? s.pullRequest(pullRequest.number)}
        </a>
      )}
    </p>
  );
}

function tryWords(entry: TaskTry, s: GoalStrings): string {
  const { name } = entry.owner;
  const why = entry.why === null ? '' : ` ·\u00a0${withoutFinalPeriod(plainLine(entry.why))}`;
  switch (entry.how) {
    case 'limited':
      return s.triedLimited(name);
    case 'failed':
      return `${s.triedFailed(name)}${why}`;
    case 'sentBack':
      return `${s.triedSentBack}${why}`;
    default:
      return s.triedMoved(name);
  }
}

export function TaskDetails({ goal, task }: { readonly goal: Goal; readonly task: GoalTask }) {
  const s = useStrings(goalStrings);
  const [saying, setSaying] = useState(false);
  const open = task.state === 'waiting' || task.state === 'working';
  const change = (what: TaskChange): Promise<unknown> =>
    host
      .call('goals.change', { goalId: goal.id, task: task.number, change: what })
      .then(keep, fail);
  return (
    <>
      <div className="gl-asked">
        <Folded text={task.task} />
      </div>
      {task.done !== '' && (
        <p className="gl-note">
          <span className="gl-label">{s.doneWhen}</span> {withoutFinalPeriod(task.done)}
        </p>
      )}
      {task.words.map((word, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: words are only ever added at the end
        <p key={index} className="gl-note">
          <span className="gl-label">{s.youAdded}</span> {word}
        </p>
      ))}
      {task.tries.map((entry) => (
        <p key={`${entry.at}:${entry.how}`} className="gl-note">
          {tryWords(entry, s)}
        </p>
      ))}
      {task.state === 'failed' && task.error !== null && (
        <p className="gl-note" data-tone="bad">
          {withoutFinalPeriod(plainLine(task.error))}
        </p>
      )}
      {task.hold?.kind === 'person' && task.hold.text !== null && (
        <p className="gl-note" data-tone="warn">
          {task.hold.text}
        </p>
      )}
      {(task.code !== null || (task.result ?? '').trim() !== '') && (
        <div className="gl-result">
          {task.code !== null && <CodeFacts code={task.code} />}
          {(task.result ?? '').trim() !== '' && <Folded text={task.result ?? ''} />}
        </div>
      )}
      {saying ? (
        <WordField
          label={s.say}
          placeholder={s.sayPlaceholder}
          action={s.send}
          onCancel={() => setSaying(false)}
          onSend={(text) => change({ kind: 'say', text }).then(() => setSaying(false))}
        />
      ) : (
        <div className="gl-acts">
          {task.threadId !== null && (
            <Button
              size={28}
              iconEnd="arrow-up-right"
              data-action="open-task"
              onClick={() => openTaskWork(task)}
            >
              {s.open}
            </Button>
          )}
          <Button size={28} data-action="say" onClick={() => setSaying(true)}>
            {s.say}
          </Button>
          <Menu
            trigger={
              <Button size={28} iconEnd="chevron-down" data-action="give">
                {s.give}
              </Button>
            }
          >
            <OwnerItems current={task.owner} onPick={(to) => void change({ kind: 'give', to })} />
          </Menu>
          {open ? (
            <Button size={28} data-action="stop-task" onClick={() => change({ kind: 'stop' })}>
              {s.stop}
            </Button>
          ) : (
            <Button size={28} data-action="again" onClick={() => change({ kind: 'again' })}>
              {s.startAgain}
            </Button>
          )}
        </div>
      )}
    </>
  );
}
