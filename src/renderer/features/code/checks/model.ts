import { isBad, type TurnChecks } from '../../../../shared/checks';

/** What the turn's footer says about its checks. */
export type ChecksLine =
  | { readonly kind: 'none' }
  | { readonly kind: 'running' }
  | { readonly kind: 'failed'; readonly count: number; readonly sent: boolean }
  | { readonly kind: 'slow'; readonly count: number; readonly sent: boolean }
  | { readonly kind: 'passed' }
  /** Nothing ran by itself; the project has tests one press away (the latest turn only). */
  | { readonly kind: 'tests' };

export function checksLine(checks: TurnChecks | null, latest: boolean): ChecksLine {
  if (checks === null || checks.state === 'stopped') return { kind: 'none' };
  if (checks.state === 'running') return { kind: 'running' };
  const bad = checks.results.filter((result) => isBad(result.status));
  const sent = checks.sentAt !== null;
  if (bad.some((result) => result.status === 'failed')) {
    return { kind: 'failed', count: bad.length, sent };
  }
  if (bad.length > 0) return { kind: 'slow', count: bad.length, sent };
  if (checks.results.some((result) => result.status === 'passed')) return { kind: 'passed' };
  return checks.testsLeft > 0 && latest ? { kind: 'tests' } : { kind: 'none' };
}
