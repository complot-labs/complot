/**
 * What the thread can ask of its host screen. Every entry is optional: a
 * control whose callback is missing is not drawn at all.
 *
 * The object the timeline hands down keeps one identity for as long as the
 * same callbacks are present, so finished rows never re-render because a
 * callback was re-created; only an entry that answers from the caller's state
 * (`canFork`) gives it a new one.
 */
import { createContext, useContext, useMemo, useRef } from 'react';
import type { NoticeAction, RequestAnswer, ToolCall } from '../../../shared/sessions';
import type { FileRef } from './markdown/paths';
import type { NoticeItem } from './model';

/** Something the caller offers next to a notice (a limit that was reached, say). */
export interface NoticeChoice {
  readonly id: string;
  readonly label: string;
  readonly onSelect: () => void;
}

/** A step's row in the caller's words, in place of the tool's own name and target. */
export interface ToolWords {
  readonly name: string;
  readonly target: string | null;
  /**
   * What the row says at its end in place of the tool's own outcome ("Failed", a duration).
   * `null` says nothing: the caller draws the outcome itself, right under the row.
   */
  readonly result?: string | null;
  /**
   * What the step says when opened, each line under its label, in place of the tool's own
   * detail (its identifier, its input as data). Empty or absent: the step does not open.
   */
  readonly said?: readonly { readonly label: string; readonly text: string }[];
  /**
   * The call runs only to wait for the person (a question, a page handed over): like a turn
   * that waits on a request, it carries no working mark and counts no seconds.
   */
  readonly waits?: boolean;
}

export interface ThreadActions {
  /** A link in the answer: opens in the system browser. */
  readonly onOpenLink?: (url: string) => void;
  /** A file path or `path:line` in the answer, in a work row or on an attachment. */
  readonly onOpenFile?: (file: FileRef) => void;
  /** The changed-files part of a turn footer: opens the changes of that turn. */
  readonly onOpenChanges?: (turnId: string) => void;
  /** "Open in changes" under one edit. */
  readonly onOpenEdit?: (itemId: string, path: string) => void;
  /** `via`: how the person gave it, a press or a key on the card. */
  readonly onAnswer?: (requestId: string, answer: RequestAnswer, via: 'press' | 'key') => void;
  /**
   * What the person does with a request the app closed on (`sessions.settleLapsed`): a question's
   * answer, being asked again, or letting it go.
   */
  readonly onSettleLapsed?: (
    requestId: string,
    act: 'answer' | 'askAgain' | 'dismiss',
    answer: RequestAnswer | null,
    via: 'press' | 'key',
  ) => void;
  readonly onRetry?: (turnId: string) => void;
  readonly onFork?: (turnId: string) => void;
  /**
   * Which turns can be forked from. Absent: every turn. It answers from the
   * caller's state: give a new function exactly when its answers may change.
   */
  readonly canFork?: (turnId: string) => boolean;
  readonly onEditMessage?: (itemId: string) => void;
  /** The row of a call that started a sub-agent: opens that sub-agent's own view. */
  readonly onOpenAgent?: (itemId: string) => void;
  /** The fix a tool names next to its notice. The person runs it; the app never does on its own. */
  readonly onNoticeAction?: (itemId: string, action: NoticeAction) => void;
  /** Opens the thread's pull request, from what was noted of it. */
  readonly onOpenPullRequest?: () => void;
  /** Extra actions for a notice, decided by the caller (switch model, wait…). */
  readonly noticeChoices?: (item: NoticeItem) => readonly NoticeChoice[];
  /** The whole output of a command whose stored output was cut. */
  readonly loadOutput?: (itemId: string) => Promise<string | null>;
  /**
   * A URL the page may load for a local image path; without it images show as a
   * named chip. A promise is waited for: return the same one for the same path
   * until it settles, then the URL itself.
   */
  readonly imageSrc?: (path: string) => string | undefined | Promise<string | undefined>;
  /**
   * Plain words for a call the caller knows (a tool of its own). `null` keeps the
   * tool's own name and target; with words, the tool's name moves into the opened detail.
   */
  readonly toolWords?: (tool: ToolCall) => ToolWords | null;
  /**
   * The address of a picture, clip or sound of the thread: a thumbnail about
   * `width` pixels wide, or the file itself when `width` is `null`. Preferred
   * over `imageSrc` when present; `undefined` falls back to it.
   */
  readonly mediaSrc?: (path: string, width: number | null) => string | undefined;
  /** Opens a file of the thread with the system's app (never a program). */
  readonly onOpenMedia?: (path: string) => void;
  /** Shows a file of the thread in its folder. */
  readonly onRevealMedia?: (path: string) => void;
  /** Saves a copy of a file of the thread where the person chooses; `name` is offered first. */
  readonly onSaveMedia?: (path: string, name?: string) => void;
  /** Puts a file of the thread on the system clipboard as the file itself (a clip, a sound). */
  readonly onCopyMediaFile?: (path: string) => Promise<void>;
  /**
   * Opens where the person sets how much is asked. With it, an approval card carries one
   * quiet way out to that setting; without it, none.
   */
  readonly onOpenLevel?: () => void;
}

export interface ThreadContextValue {
  readonly actions: ThreadActions;
  /** Whether the text of the tool's thinking can be opened. */
  readonly showReasoning: boolean;
  /** The thread's working folder: a path under it is written from it. */
  readonly cwd?: string | null;
  /**
   * A turn's steps fold into one line while it works and after: every step opens on demand.
   * Off, they are listed while the turn runs, as before.
   */
  readonly foldSteps?: boolean;
}

const NOTHING: ThreadContextValue = { actions: {}, showReasoning: true };

export const ThreadContext = createContext<ThreadContextValue>(NOTHING);

export function useThread(): ThreadContextValue {
  return useContext(ThreadContext);
}

type ActionName = keyof ThreadActions;

const ACTION_NAMES: readonly ActionName[] = [
  'onOpenLink',
  'onOpenFile',
  'onOpenChanges',
  'onOpenEdit',
  'onAnswer',
  'onSettleLapsed',
  'onRetry',
  'onFork',
  'canFork',
  'onEditMessage',
  'onOpenAgent',
  'onNoticeAction',
  'onOpenPullRequest',
  'noticeChoices',
  'loadOutput',
  'imageSrc',
  'toolWords',
  'mediaSrc',
  'onOpenMedia',
  'onRevealMedia',
  'onSaveMedia',
  'onCopyMediaFile',
  'onOpenLevel',
];

/**
 * Entries that answer from the caller's state at the moment a row asks (which
 * turn is the last one, whether a turn runs) instead of doing something. A
 * row draws what they answer, so they are handed down as given and the object
 * takes a new identity with them: a row drawn before the answer changed is
 * drawn again. The caller keeps each one's identity until its answer may
 * change (a `useCallback` on what it reads), never one per render.
 */
const ANSWERS = new Set<ActionName>(['canFork']);

/**
 * What the object stands for: the callbacks present, and each answering entry
 * itself. While these are the same, the object is the same.
 */
export function actionsVersion(props: ThreadActions): readonly [string, unknown] {
  return [ACTION_NAMES.filter((name) => props[name] !== undefined).join(' '), props.canFork];
}

/**
 * The object for a version: each callback behind a wrapper that calls the
 * caller's latest one, each answering entry as given.
 */
export function buildActions(
  present: string,
  latest: { readonly current: ThreadActions },
): ThreadActions {
  const actions: Record<string, unknown> = {};
  for (const name of present.split(' ')) {
    if (name === '') continue;
    const action = name as ActionName;
    if (ANSWERS.has(action)) {
      actions[name] = latest.current[action];
      continue;
    }
    actions[name] = (...args: unknown[]): unknown => {
      const call = latest.current[action] as ((...values: unknown[]) => unknown) | undefined;
      return call?.(...args);
    };
  }
  return actions as ThreadActions;
}

/**
 * The caller's callbacks behind one object that keeps its identity for as long
 * as the same callbacks are present, so rows never re-render because a parent
 * re-created a function. An answering entry (see `ANSWERS`) is part of that
 * identity.
 */
export function useStableActions(props: ThreadActions): ThreadActions {
  const latest = useRef(props);
  latest.current = props;
  const [present, answers] = actionsVersion(props);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `answers` is what the object hands down as given
  return useMemo(() => buildActions(present, latest), [present, answers]);
}
