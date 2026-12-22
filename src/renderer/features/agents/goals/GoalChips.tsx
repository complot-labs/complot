/** Above the message field, a way back to a plan that runs and is out of sight. */
import type { Goal } from '../../../../shared/goals';
import { useStrings } from '../../../lib/i18n';
import { Icon } from '../../../ui/Icon';
import { openAt } from '../team';
import { progressOf, waitsOf } from './model';
import { useOnScreen, useRunningGoals } from './store';
import { goalStrings } from './strings';

function GoalChip({ goal }: { readonly goal: Goal }) {
  const s = useStrings(goalStrings);
  const seen = useOnScreen(goal.id);
  if (seen || goal.itemId === null) return null;
  const { done, total } = progressOf(goal);
  const waits = waitsOf(goal);
  return (
    <button
      type="button"
      className="gl-chip"
      data-chip="own"
      data-goal-chip={goal.id}
      aria-label={s.showPlan(goal.title)}
      onClick={() => openAt(goal.agentId, goal.threadId, goal.itemId)}
    >
      <span className="gl-chip-name">{goal.title}</span>
      <span className="gl-chip-count">{s.progress(done, total)}</span>
      {waits > 0 && <span className="gl-chip-waits">{s.needsYou(waits)}</span>}
      <Icon name="arrow-up" size={12} />
    </button>
  );
}

/** Every plan of a conversation that runs: each its own chip of the dock. */
export function GoalChips({ threadId }: { readonly threadId: string | null }) {
  const goals = useRunningGoals(threadId);
  return goals.map((goal) => <GoalChip key={goal.id} goal={goal} />);
}
