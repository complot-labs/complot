/** What came of today's work: every task that ended, its result one press away. */
import { useMemo, useState, useSyncExternalStore } from 'react';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { Icon } from '../../../ui/Icon';
import { Popover } from '../../../ui/Popover';
import { clock } from '../format';
import { openAt, teamStore } from '../team';
import { goalsStore } from './store';
import { goalStrings } from './strings';
import { type DayTask, dayOf } from './today';

/** The day by this computer's clock. */
export function useDay(): readonly DayTask[] {
  const delegations = useSyncExternalStore(teamStore.subscribe, () => teamStore.get().delegations);
  const goals = useSyncExternalStore(goalsStore.subscribe, () => goalsStore.get().goals);
  return useMemo(
    () => dayOf(delegations, goals, new Date().setHours(0, 0, 0, 0)),
    [delegations, goals],
  );
}

export function DayPopover({
  day,
  label,
}: {
  readonly day: readonly DayTask[];
  readonly label: string;
}) {
  const s = useStrings(goalStrings);
  const language = useLanguage();
  const [open, setOpen] = useState(false);
  return (
    <Popover
      title={s.today}
      side="bottom"
      align="start"
      open={open}
      onOpenChange={setOpen}
      trigger={
        <button type="button" className="ch-tile-day" data-action="open-day">
          {label}
        </button>
      }
    >
      <ul className="gl-day">
        {day.slice(0, 30).map((task) => (
          <li key={task.key}>
            <button
              type="button"
              className="gl-day-row"
              data-state={task.state}
              onClick={() => {
                setOpen(false);
                openAt(task.agentId, task.threadId, task.itemId);
              }}
            >
              <span className="gl-mark" data-mark={task.state}>
                <Icon name={task.state === 'done' ? 'circle-check' : 'circle-x'} size={16} />
              </span>
              <span className="gl-day-title">{task.title}</span>
              <span className="gl-day-meta">
                {task.owner.name}
                {' ·\u00a0'}
                {clock(task.at, language)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Popover>
  );
}
