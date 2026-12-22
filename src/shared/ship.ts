/**
 * Shipping: what ties a thread's pull request back to the thread once it is
 * open. The git and hosting domains do the work of committing, pushing and
 * opening; this domain watches what happens next (failing checks, reviews,
 * the merge) and brings it to the thread, within limits the person sets.
 *
 * Optional values are `null`; times are epoch milliseconds.
 */

import type { MergeMethod, RepoRef } from './hosting';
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
  /** The last time the app woke the agent in this thread, and what for. */
  readonly lastWake: LastWake | null;
}

export interface LastWake {
  readonly at: number;
  readonly kind: 'checksFailed' | 'changesRequested';
  /** The names of the checks that failed, or of the reviewer; '' when nobody is named. */
  readonly what: string;
  /** The commit it was for. */
  readonly headSha: string;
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

/**
 * The person's word that a thread's pull request is merged as soon as its
 * checks pass. It is for one commit: a new one takes it back, and so does
 * anything that needs the person (a failed check, requested changes, a conflict).
 */
export interface PendingMerge {
  readonly threadId: string;
  readonly repo: RepoRef;
  readonly number: number;
  readonly method: MergeMethod;
  /** The commit the person agreed to merge. */
  readonly headSha: string;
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

/** Projects by id. */
const projectIds: SettingSpec<readonly string[]> = {
  default: [],
  parse: (value) =>
    Array.isArray(value) &&
    value.length <= 2000 &&
    value.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 128)
      ? (value as readonly string[])
      : undefined,
};

export const shipSettings = {
  /** What a thread does when its pull request needs attention, unless the thread says otherwise. */
  watch: choice(WATCH_MODES, 'notify'),
  /** Automatic messages in a row before the app only notifies, until the person writes. */
  maxWakes: integer(3, { min: 1, max: 20 }),
  /** Whether fixing by itself was offered on a pull request: it is asked once. */
  autofixOffered: flag(false),
  /** Archive a thread when its pull request merges. */
  archiveOnMerge: flag(false),
  /** Offer the pull request tools to coding tools in Code threads. */
  pullRequestTools: flag(true),
  /** The answer given to "commit on the default branch?", per project. */
  defaultBranch,
  /** Where installing the dependencies in every new copy was offered: it is asked once per project. */
  installOffered: projectIds,
  /** Two columns in the diff viewer when the panel is wide enough. */
  diffSplit: flag(false),
  /** Long lines wrap: `auto` where the room is narrow (under 640 px), or always, or never. */
  diffWrap: choice(['auto', 'on', 'off'] as const, 'auto'),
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
    /** The merge a thread's pull request waits for, if the person asked for one. */
    pendingMerge: { params: { readonly threadId: string }; result: PendingMerge | null };
    /** Merges it when its checks pass (at once, when they have). Asked and confirmed by the person. */
    mergeWhenPassed: {
      params: {
        readonly threadId: string;
        readonly repo: RepoRef;
        readonly number: number;
        readonly method: MergeMethod;
        /** Refuse if the head moved since the person looked. */
        readonly expectedHead: string;
      };
      result: PendingMerge | null;
    };
    /** Takes that word back. */
    dropPendingMerge: { params: { readonly threadId: string }; result: void };
  };
  events: {
    watchChanged: ThreadWatch;
    pendingMergeChanged: { readonly threadId: string; readonly merge: PendingMerge | null };
    acted: WatchAction;
    /** A pull request seen in the thread's own output was linked to it. */
    linked: { readonly threadId: string; readonly repo: RepoRef; readonly number: number };
  };
}
