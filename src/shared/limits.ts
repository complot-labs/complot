/**
 * What the app offers when a coding tool stops on its plan's limit: continue
 * the thread when the limit resets, or hand the work to another installed
 * tool. Nothing here runs on its own: a continuation exists only because the
 * person asked for exactly that one, and it can be cancelled until it runs.
 *
 * Payload rule (see rpc/spec.ts): plain JSON only. Optional values are `null`.
 */

import type { ProviderId, Thread } from './sessions';
import { integer } from './setting';

/** A thread that sends on by itself at a time the person chose (the limit's reset). */
export interface Continuation {
  readonly threadId: string;
  readonly providerId: ProviderId;
  /** When it sends. */
  readonly at: number;
  /**
   * What it sends: the thread's first queued message when there is one
   * (`queuedId`), otherwise `text`, the words the person saw on the button.
   */
  readonly queuedId: string | null;
  readonly text: string;
  readonly createdAt: number;
}

/** Why work moves to another tool: its limit stopped it, or the person picked another tool's model. */
export type HandOffReason = 'limit' | 'switch';

/** How a continuation ended, for the thread and the notification. */
export interface ContinuationRun {
  readonly threadId: string;
  readonly ok: boolean;
  /** Why it could not send, when it could not. */
  readonly error: string | null;
}

export interface LimitsDomain {
  methods: {
    continuations: { params: undefined; result: readonly Continuation[] };
    /**
     * Sends the thread on at `at`: its first queued message, or a short
     * "continue" in the person's language. Replaces an earlier one for the
     * same thread. Kept across restarts; a time that passed while the app was
     * closed sends once the app runs again.
     */
    continueAt: {
      params: { readonly threadId: string; readonly at: number };
      result: Continuation;
    };
    cancel: { params: { readonly threadId: string }; result: void };
    /** What a hand-off would send to the other tool: the task, what was done, what is left. */
    brief: { params: { readonly threadId: string }; result: string };
    /**
     * Starts a new thread in the same folder on another installed tool, with
     * the brief as its first message. Only when the person asks for it.
     * `model` / `effort` are option ids of that tool's own model and
     * effort-like controls (left out or `null`: what the tool would start
     * with). `reason` says why the work moves: `limit` (the default, the
     * limit's offer) or `switch` (the person picked that tool's model).
     */
    handOff: {
      params: {
        readonly threadId: string;
        readonly providerId: ProviderId;
        readonly model?: string | null;
        readonly effort?: string | null;
        readonly reason?: HandOffReason | null;
      };
      result: { readonly threadId: string };
    };
    /**
     * A Code thread goes on in place with another installed tool, or another model of its own:
     * the same thread, folder, branch and items; one quiet line says on what from here; the new
     * tool's first session hears the conversation so far and where the work stands. A running
     * turn finishes first, and the line says the change comes with the next message. `model` /
     * `effort` are option ids of the target's own controls (`null`: the effort last used with
     * that model, else its own). The target's access controls are never the thread's: they are
     * the ones last chosen for that tool in the same project (never an unrestricted one), else
     * the tool's own default. An agent's conversation moves with its agent (`agents.update`).
     */
    moveThread: {
      params: {
        readonly threadId: string;
        readonly providerId: ProviderId;
        readonly model?: string | null;
        readonly effort?: string | null;
      };
      result: Thread;
    };
  };
  events: {
    changed: readonly Continuation[];
    ran: ContinuationRun;
  };
}

export const limitsSettings = {
  /** From this share of a plan window, the usage ring turns to the warning color and the composer says so. */
  warnAt: integer(90, { min: 50, max: 100 }),
};

/** When a continuation sends, after the reset the tool announced: resets are not always exact. */
export const CONTINUE_GRACE_MS = 60_000;
