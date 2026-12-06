/**
 * The plan a turn works through: one numbered list in a quiet card. Done is a
 * check in a circle and struck through; the step being worked on is the only
 * line at full strength and carries the working indicator while the turn
 * runs; what has not started is a dotted circle.
 */
import type { PlanStep } from '../../../shared/sessions';
import { useStrings } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { Popover } from '../../ui/Popover';
import { WorkingIndicator } from './motif';
import { threadStrings } from './strings';
import { countDone, type TaskProgress } from './tasks';

export interface PlanListProps {
  readonly steps: readonly PlanStep[];
  /** The turn runs: the step in progress carries the working indicator. */
  readonly live?: boolean;
  /** Inside the popover of the tasks chip: no edge of its own, and no count, which the chip says. */
  readonly bare?: boolean;
}

export function PlanList({ steps, live = false, bare = false }: PlanListProps) {
  const s = useStrings(threadStrings);
  const label = { done: s.stepDone, active: s.stepActive, pending: s.stepPending };
  return (
    <div className="th-plan" data-bare={bare ? '' : undefined}>
      {!bare && (
        <p className="th-plan-count" data-numeric="">
          {s.tasksOf(countDone(steps), steps.length)}
        </p>
      )}
      <ol className="th-plan-steps">
        {steps.map((step, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a plan is replaced whole; its steps have no identity but their position
          <li key={index} className="th-plan-step" data-status={step.status}>
            <span className="th-plan-mark" role="img" aria-label={label[step.status]}>
              {step.status === 'done' ? (
                <Icon name="circle-check" size={14} />
              ) : step.status === 'pending' ? (
                <Icon name="circle-dashed" size={14} />
              ) : live ? (
                <WorkingIndicator size={12} />
              ) : (
                <Icon name="circle-dot" size={14} />
              )}
            </span>
            <span className="th-plan-n" data-numeric="">
              {index + 1}.
            </span>
            <span className="th-plan-text">{step.text}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

export interface TasksChipProps {
  readonly progress: TaskProgress;
}

/**
 * The plan under way, above the message pill: the working indicator and how
 * far it is. A press opens the list. It exists only while a turn runs and its
 * plan still has a step to do.
 */
export function TasksChip({ progress }: TasksChipProps) {
  const s = useStrings(threadStrings);
  return (
    <Popover
      side="top"
      align="start"
      title={s.tasks}
      hideTitle
      className="th-tasks-list"
      trigger={
        <button type="button" className="th-tasks ui-glass" data-control="tasks">
          <WorkingIndicator size={12} />
          <span className="ui-label" data-numeric="">
            {s.tasksShort(progress.done, progress.total)}
          </span>
        </button>
      }
    >
      {/* The popover stands outside the thread: `th-scope` gives it the thread's own values. */}
      <div className="th-scope">
        <PlanList steps={progress.steps} live bare />
      </div>
    </Popover>
  );
}
