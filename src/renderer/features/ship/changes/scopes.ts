import type { ShipFacts } from '../../../../shared/git';

export type ScopeId = 'turn' | 'uncommitted' | 'branch' | 'commits';

export interface ScopesInput {
  /** What the plan says of the folder; null until it is read. */
  readonly facts: Pick<
    ShipFacts,
    'branch' | 'head' | 'onDefault' | 'baseRef' | 'aheadOfBase'
  > | null;
  /** The plan cannot be read at all. */
  readonly failed: boolean;
  /** The app has just made the folder: its branch has nothing of its own, whatever the plan adds. */
  readonly made: boolean;
  /** The folder's status is here. */
  readonly read: boolean;
  readonly hasTurn: boolean;
  readonly picked: ScopeId | null;
}

export interface Scopes {
  readonly available: readonly ScopeId[];
  readonly scopeId: ScopeId;
  /** The folder is on a branch of its own, to be compared with a base. */
  readonly hasBranch: boolean;
  /**
   * The scope to open on is known. A branch with commits of its own opens on them, so for any
   * folder the app did not just make nothing is drawn before the plan: it would open on one scope
   * and pass to the other.
   */
  readonly ready: boolean;
  /** The diff of that scope can be asked for: a folder just made waits for its status alone. */
  readonly readable: boolean;
}

export function scopesOf({ facts, failed, made, read, hasTurn, picked }: ScopesInput): Scopes {
  const hasBranch =
    facts !== null &&
    facts.branch !== null &&
    !facts.onDefault &&
    facts.baseRef !== null &&
    facts.head !== null;
  const branchHasCommits = hasBranch && (facts?.aheadOfBase ?? 0) > 0;
  const available: ScopeId[] = [];
  if (hasTurn) available.push('turn');
  available.push('uncommitted');
  // A branch with no commit of its own has nothing to compare: the scope does not exist.
  if (branchHasCommits) available.push('branch');
  if (facts !== null && facts.head !== null) available.push('commits');
  const fallback: ScopeId = branchHasCommits ? 'branch' : 'uncommitted';
  const known = facts !== null || failed;
  return {
    available,
    scopeId: picked !== null && available.includes(picked) ? picked : fallback,
    hasBranch,
    ready: known || made,
    readable: known || (made && read),
  };
}
