/**
 * What a running turn is doing, as the sign that shows it (`motif/indicator/patterns.ts`): one
 * place decides, for a thread in Code and for an agent's room.
 */
import type { Item } from '../../../shared/sessions';
import type { IndicatorPattern } from '../motif/indicator/patterns';

/** The sign of the item under way: a step works, a sub-agent is a team, anything else thinks. */
export function signOf(item: Item | null): IndicatorPattern {
  if (item === null) return 'think';
  if (item.kind === 'text') return 'write';
  if (item.kind === 'tool') return item.tool.category === 'agent' ? 'team' : 'work';
  return item.kind === 'plan' ? 'work' : 'think';
}
