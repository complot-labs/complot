/**
 * Shipping: what ties a thread's pull request back to the thread once it is
 * open. The git and hosting domains do the work of committing, pushing and
 * opening; this domain watches what happens next (failing checks, reviews,
 * the merge) and brings it to the thread, within limits the person sets.
 *
 * Optional values are `null`; times are epoch milliseconds.
 */

import type { RepoRef } from './hosting';
import { choice, flag, integer, type SettingSpec } from './setting';

/**
 * What the app does in a thread when its pull request needs attention.
 * `notify` adds an unread notice; `wake` also sends the details to the coding
 * tool as a message, which spends the person's subscription on its own.
 */
export const WATCH_MODES = ['off', 'notify', 'wake'] as const;
export type WatchMode = (typeof WATCH_MODES)[number];

/** The answer to "you are on the default branch": make a branch first, or commit to it. */
export const DEFAULT_BRANCH_CHOICES = ['branch', 'direct'] as const;
export type DefaultBranchChoice = (typeof DEFAULT_BRANCH_CHOICES)[number];

export interface ThreadWatch {
  readonly threadId: string;
  /** The thread's own choice; `null` follows the `ship.watch` setting. */
  readonly mode: WatchMode | null;
  /** What applies now. */
  readonly effective: WatchMode;
  /** Automatic messages sent since the person last wrote in the thread. */
  readonly wakes: number;
  /** The `ship.maxWakes` setting: at this many the app only notifies. */
  readonly limit: number;
}

/** Something the watch did in a thread. */
export interface WatchAction {
  readonly threadId: string;
  readonly repo: RepoRef;
  readonly number: number;
  readonly kind: 'checksFailed' | 'changesRequested' | 'conflicts' | 'newComments' | 'merged';
  /** `woke`: a message was sent to the coding tool. `notified`: a notice was added. */
  readonly did: 'woke' | 'notified';
  /** Why a thread set to `wake` was only notified; `null` otherwise. */
  readonly held: 'limit' | null;
  readonly at: number;
}

/** A remembered answer per project id (or per folder for a thread outside a project). */
const defaultBranch: SettingSpec<Readonly<Record<string, DefaultBranchChoice>>> = {
  default: {},
  parse: (value) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
    const entries = Object.entries(value);
    if (entries.length > 500) return undefined;
    const out: Record<string, DefaultBranchChoice> = {};
    for (const [key, answer] of entries) {
      if (key.length === 0 || key.length > 512) return undefined;
      if (answer !== 'branch' && answer !== 'direct') return undefined;
      out[key] = answer;
    }
    return out;
  },
};

export const shipSettings = {
  /** What a thread does when its pull request needs attention, unless the thread says otherwise. */
  watch: choice(WATCH_MODES, 'notify'),
  /** Automatic messages in a row before the app only notifies, until the person writes. */
  maxWakes: integer(3, { min: 1, max: 20 }),
  /** Archive a thread when its pull request merges. */
  archiveOnMerge: flag(false),
  /** Offer the pull request tools to coding tools in Code threads. */
  pullRequestTools: flag(true),
  /** The answer given to "commit on the default branch?", per project. */
  defaultBranch,
  /** Two columns in the diff viewer when the panel is wide enough. */
  diffSplit: flag(false),
  /** Hide changes that are only whitespace. */
  diffIgnoreWhitespace: flag(false),
};

export interface ShipDomain {
  methods: {
    watchState: { params: { readonly threadId: string }; result: ThreadWatch };
    /** `mode: null` goes back to following the setting. */
    setWatch: {
      params: { readonly threadId: string; readonly mode: WatchMode | null };
      result: ThreadWatch;
    };
    /**
     * The person is writing in that thread right now. An automatic message
     * waits until this has not been said for a few seconds.
     */
    typing: { params: { readonly threadId: string }; result: void };
  };
  events: {
    watchChanged: ThreadWatch;
    acted: WatchAction;
    /** A pull request seen in the thread's own output was linked to it. */
    linked: { readonly threadId: string; readonly repo: RepoRef; readonly number: number };
  };
}
