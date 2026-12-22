import { isValidElement, useRef } from 'react';

type Call = (...args: unknown[]) => unknown;

/** What was handed out last, by the place it stands at in the props (`place.branch`). */
interface Kept {
  readonly calls: Map<string, { latest: Call; readonly steady: Call }>;
  readonly objects: Map<string, Readonly<Record<string, unknown>>>;
}

/** What a part calls when something happens (`onSend`): it never draws from it. */
const isEvent = (name: string): boolean => /^on[A-Z]/.test(name);

/** An object written in place, not one with a life of its own: an element, an instance, a ref. */
function isPlain(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || isValidElement(value)) return false;
  if (Object.getPrototypeOf(value) !== Object.prototype) return false;
  return !(Object.keys(value).length === 1 && 'current' in value);
}

function sameEntries(
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
): boolean {
  const names = Object.keys(after);
  return (
    names.length === Object.keys(before).length &&
    names.every((name) => name in before && Object.is(before[name], after[name]))
  );
}

function hold(at: string, name: string, value: unknown, kept: Kept): unknown {
  if (typeof value === 'function') {
    if (!isEvent(name)) return value;
    const known = kept.calls.get(at);
    if (known !== undefined) {
      known.latest = value as Call;
      return known.steady;
    }
    const entry = { latest: value as Call, steady: (...args: unknown[]) => entry.latest(...args) };
    kept.calls.set(at, entry);
    return entry.steady;
  }
  return isPlain(value) ? holdAll(at, value, kept) : value;
}

/** The same object as last time while everything in it is the same. */
export function holdAll<T extends Readonly<Record<string, unknown>>>(
  at: string,
  value: T,
  kept: Kept,
): T {
  const held: Record<string, unknown> = {};
  for (const [name, entry] of Object.entries(value)) {
    held[name] = hold(`${at}.${name}`, name, entry, kept);
  }
  const before = kept.objects.get(at);
  if (before !== undefined && sameEntries(before, held)) return before as T;
  // Nothing in it was replaced: it goes on as itself.
  const next = sameEntries(value, held) ? value : held;
  kept.objects.set(at, next);
  return next as T;
}

export const newKept = (): Kept => ({ calls: new Map(), objects: new Map() });

/**
 * Props for a memoized part under a screen that is drawn often: the same object, until something
 * the part draws from changes. The screen writes its handlers and small objects in place, new
 * each time it is drawn; here an event handler (`onSomething`) keeps one identity and calls the
 * latest, and a plain object is the one before while all it holds is the same. Anything else (a
 * list, a function that gives an answer, an element) counts as changed when it is another one.
 */
export function useSteadyProps<T extends object>(props: T): T {
  const kept = useRef<Kept | null>(null);
  kept.current ??= newKept();
  return holdAll('', props as Readonly<Record<string, unknown>>, kept.current) as T;
}

/** The list as it was while it holds the same entries, however often it is made again. */
export function useSameList<T>(list: readonly T[]): readonly T[] {
  const kept = useRef(list);
  if (!sameList(kept.current, list)) kept.current = list;
  return kept.current;
}

export function sameList<T>(before: readonly T[], after: readonly T[]): boolean {
  return before.length === after.length && before.every((entry, at) => Object.is(entry, after[at]));
}
