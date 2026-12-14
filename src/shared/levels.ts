/**
 * How much an agent may do without asking: the one level that rules every ask
 * of the app (a site to open, an action on a page, an app that sends or
 * deletes, a routine, a new agent).
 *
 * The person chooses it in two places that never contradict each other. A
 * tool that has a mode of its own that asks nothing (its access option marked
 * `unrestricted`) sets the level when that mode is chosen: the app then asks
 * nothing either. Otherwise the app's own level is the one the person chose
 * (`ask`, `guided`, `free`). The tool's modes keep the tool's words; the app's
 * level has the app's.
 *
 * What no level changes: card details and passwords are never typed by an
 * agent, and money has its own choice (`spendingAt`).
 */
import type { SpendingRule } from './agents';
import type { PolicyMode } from './browser';
import type { ControlOption, SessionControl } from './sessions';

/** The tool's own option that lifts every limit, when the agent runs on one. */
export function liftedBy(
  controls: readonly SessionControl[],
  values: Readonly<Record<string, string>>,
): ControlOption | null {
  for (const control of controls) {
    if (control.role !== 'access') continue;
    const id = values[control.id] ?? control.value;
    const option = control.options.find((entry) => entry.id === id);
    if (option !== undefined && option.unavailable === null && option.risk === 'unrestricted') {
      return option;
    }
  }
  return null;
}

/** The level an agent works at: `free` under its tool's own top mode, else the app's level. */
export function levelOf(
  controls: readonly SessionControl[],
  values: Readonly<Record<string, string>>,
  chosen: PolicyMode,
): PolicyMode {
  return liftedBy(controls, values) === null ? chosen : 'free';
}

/**
 * What the browser is told about money. Spending keeps its own choice at
 * every level; "Without asking" counts only where nothing else asks either.
 */
export function spendingAt(level: PolicyMode, rule: SpendingRule): SpendingRule {
  return rule === 'without' && level !== 'free' ? 'ask' : rule;
}
