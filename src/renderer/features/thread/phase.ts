/**
 * What a running turn is doing, as the sign that shows it (`motif/indicator/patterns.ts`): one
 * place decides, so the line in the thread, the chip over the message box and the lists agree.
 */
import type { Item, ThreadState } from '../../../shared/sessions';
import type { IndicatorPattern } from '../motif/indicator/patterns';

/** The sign of the item under way: a step works, a sub-agent is a team, anything else thinks. */
export function signOf(item: Item | null): IndicatorPattern {
  if (item === null) return 'think';
  if (item.kind === 'text') return 'write';
  if (item.kind === 'tool') return item.tool.category === 'agent' ? 'team' : 'work';
  return item.kind === 'plan' ? 'work' : 'think';
}

/**
 * Whether the turn under way is writing its answer: its newest item is text that still grows.
 * Then nothing in the thread carries the sign (the words that arrive are the sign there), and
 * the chip over the message box does.
 */
export function isWriting(items: readonly Item[], state: ThreadState): boolean {
  if (state !== 'running') return false;
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];
    if (item === undefined || item.turnId === null) continue;
    return item.kind === 'text' && item.streaming && item.text.trim() !== '';
  }
  return false;
}
