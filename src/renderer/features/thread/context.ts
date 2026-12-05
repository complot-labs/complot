/**
 * What the thread can ask of its host screen. Every entry is optional: a
 * control whose callback is missing is not drawn at all.
 *
 * The object the timeline hands down keeps one identity for its whole life,
 * so finished rows never re-render because a callback was re-created.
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
  readonly onAnswer?: (requestId: string, answer: RequestAnswer) => void;
  readonly onRetry?: (turnId: string) => void;
  readonly onFork?: (turnId: string) => void;
  /** Which turns can be forked from. Absent: every turn. */
  readonly canFork?: (turnId: string) => boolean;
  readonly onEditMessage?: (itemId: string) => void;
  /** The fix a tool names next to its notice. The person runs it; the app never does on its own. */
  readonly onNoticeAction?: (itemId: string, action: NoticeAction) => void;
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
}

export interface ThreadContextValue {
  readonly actions: ThreadActions;
  /** Whether the text of the tool's thinking can be opened. */
  readonly showReasoning: boolean;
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
  'onRetry',
  'onFork',
  'canFork',
  'onEditMessage',
  'onNoticeAction',
  'noticeChoices',
  'loadOutput',
  'imageSrc',
  'toolWords',
  'mediaSrc',
  'onOpenMedia',
  'onRevealMedia',
  'onSaveMedia',
];

/**
 * The caller's callbacks behind one object that keeps its identity for as long
 * as the same callbacks are present, so rows never re-render because a parent
 * re-created a function.
 */
export function useStableActions(props: ThreadActions): ThreadActions {
  const latest = useRef(props);
  latest.current = props;
  const present = ACTION_NAMES.filter((name) => props[name] !== undefined).join(' ');
  return useMemo(() => {
    const actions: Record<string, unknown> = {};
    for (const name of present.split(' ')) {
      if (name === '') continue;
      actions[name] = (...args: unknown[]): unknown => {
        const call = latest.current[name as ActionName] as
          | ((...values: unknown[]) => unknown)
          | undefined;
        return call?.(...args);
      };
    }
    return actions as ThreadActions;
  }, [present]);
}
