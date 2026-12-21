import type { TerminalInfo } from '../../../../shared/terminal';
import type { TabMark } from '../kinds';

/**
 * A terminal tab as plain data: what it remembers, every change the tab makes
 * to it, and the decisions that do not need a shell to be taken (what a tab
 * shows in the strip, whether closing it must ask first). Nothing here knows
 * React or the host.
 */

export type SplitDirection = 'row' | 'column';

/** What a terminal tab remembers (its `tab.state`, read tolerantly). */
export interface TerminalTabState {
  /** The host sessions it shows: none (not started), one, or two when split. */
  readonly sessions: readonly string[];
  /** How two panes sit: side by side (`row`) or one above the other (`column`). */
  readonly split: SplitDirection | null;
  /** The pane that has the caret. */
  readonly focused: 0 | 1;
  /** The shell it starts with; null is the person's default shell. */
  readonly shellId: string | null;
  /** The first pane's share of the space when split. */
  readonly ratio: number;
}

export const MIN_RATIO = 0.15;
export const MAX_RATIO = 0.85;
const EVEN = 0.5;

const clampRatio = (ratio: number): number => Math.min(MAX_RATIO, Math.max(MIN_RATIO, ratio));

export function readState(raw: Readonly<Record<string, unknown>>): TerminalTabState {
  const sessions: string[] = [];
  if (Array.isArray(raw.sessions)) {
    for (const id of raw.sessions) {
      if (typeof id === 'string' && id !== '' && !sessions.includes(id) && sessions.length < 2) {
        sessions.push(id);
      }
    }
  }
  const two = sessions.length === 2;
  const ratio = typeof raw.ratio === 'number' && Number.isFinite(raw.ratio) ? raw.ratio : EVEN;
  return {
    sessions,
    split: two ? (raw.split === 'column' ? 'column' : 'row') : null,
    focused: two && raw.focused === 1 ? 1 : 0,
    shellId: typeof raw.shellId === 'string' && raw.shellId !== '' ? raw.shellId : null,
    ratio: clampRatio(ratio),
  };
}

/** The state as the tab system keeps it: a key that says nothing is removed. */
export function toPatch(state: TerminalTabState): Record<string, unknown> {
  return {
    sessions: [...state.sessions],
    split: state.split ?? undefined,
    focused: state.focused === 1 ? 1 : undefined,
    shellId: state.shellId ?? undefined,
    ratio: state.ratio === EVEN ? undefined : state.ratio,
  };
}

/** The state of a tab that is opened with it: only what says something. */
export function toState(state: TerminalTabState): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(toPatch(state)).filter(([, value]) => value !== undefined),
  );
}

export function sameState(a: TerminalTabState, b: TerminalTabState): boolean {
  return (
    a.sessions.length === b.sessions.length &&
    a.sessions.every((id, index) => id === b.sessions[index]) &&
    a.split === b.split &&
    a.focused === b.focused &&
    a.shellId === b.shellId &&
    a.ratio === b.ratio
  );
}

export const isStarted = (state: TerminalTabState): boolean => state.sessions.length > 0;

/** The session of the pane that has the caret; null when the tab is not started. */
export function focusedSession(state: TerminalTabState): string | null {
  return state.sessions[state.focused] ?? state.sessions[0] ?? null;
}

/** A shell started in a tab that had none. */
export function started(state: TerminalTabState, sessionId: string): TerminalTabState {
  return { ...state, sessions: [sessionId], split: null, focused: 0 };
}

/** A second pane beside or below the first; it takes the caret. A tab holds two panes at most. */
export function splitAdded(
  state: TerminalTabState,
  sessionId: string,
  direction: SplitDirection,
): TerminalTabState {
  const first = state.sessions[0];
  if (first === undefined) return started(state, sessionId);
  if (state.sessions.length > 1 || first === sessionId) return state;
  return { ...state, sessions: [first, sessionId], split: direction, focused: 1 };
}

/** One pane closed: the other fills the tab. Closing the only pane leaves the tab not started. */
export function paneClosed(state: TerminalTabState, index: number): TerminalTabState {
  if (index < 0 || index >= state.sessions.length) return state;
  return {
    ...state,
    sessions: state.sessions.filter((_, at) => at !== index),
    split: null,
    focused: 0,
  };
}

/**
 * Sessions the host no longer has (it restarted, or they were closed from
 * elsewhere) leave the tab. With none left it is not started again, and
 * nothing starts by itself. Returns the same state when every session lives.
 */
export function sessionsGone(
  state: TerminalTabState,
  alive: (sessionId: string) => boolean,
): TerminalTabState {
  const kept = state.sessions.filter(alive);
  if (kept.length === state.sessions.length) return state;
  return { ...state, sessions: kept, split: null, focused: 0 };
}

/** A new shell takes the place of one that exited, in the same pane. */
export function restarted(state: TerminalTabState, oldId: string, newId: string): TerminalTabState {
  if (!state.sessions.includes(oldId) || state.sessions.includes(newId)) return state;
  return { ...state, sessions: state.sessions.map((id) => (id === oldId ? newId : id)) };
}

export function paneFocused(state: TerminalTabState, index: number): TerminalTabState {
  if (index !== 0 && index !== 1) return state;
  if (index >= state.sessions.length || index === state.focused) return state;
  return { ...state, focused: index };
}

export function resized(state: TerminalTabState, ratio: number): TerminalTabState {
  const next = clampRatio(ratio);
  return next === state.ratio ? state : { ...state, ratio: next };
}

export function withShell(state: TerminalTabState, shellId: string | null): TerminalTabState {
  return state.shellId === shellId ? state : { ...state, shellId };
}

/** The first pane's size in pixels for a share of `total`, and the limits its handle moves within. */
export function paneSize(
  ratio: number,
  total: number,
  smallest: number,
): { readonly value: number; readonly min: number; readonly max: number } {
  const min = Math.min(smallest, Math.floor(total / 2));
  const max = Math.max(min, total - min);
  return { value: Math.min(max, Math.max(min, Math.round(total * ratio))), min, max };
}

/**
 * Where a session someone asked to see goes: the tab that already shows it
 * (its pane takes the caret), else a tab that is not started, else a new tab.
 */
export function placeSession(
  sessionId: string,
  tabs: readonly { readonly id: string; readonly state: Readonly<Record<string, unknown>> }[],
):
  | { readonly tabId: string; readonly remember: Record<string, unknown> }
  | { readonly state: Record<string, unknown> } {
  for (const tab of tabs) {
    const state = readState(tab.state);
    const at = state.sessions.indexOf(sessionId);
    if (at >= 0) return { tabId: tab.id, remember: toPatch(paneFocused(state, at)) };
  }
  for (const tab of tabs) {
    const state = readState(tab.state);
    if (!isStarted(state)) return { tabId: tab.id, remember: toPatch(started(state, sessionId)) };
  }
  return { state: toState(started(readState({}), sessionId)) };
}

// --------------------------------------------------------------- what runs

/**
 * Something would be stopped if this session ended now: a command in the
 * foreground, or a script that was started and has not finished (its command
 * is typed at the first prompt, so a moment passes before the shell reports it).
 */
export function isBusy(info: TerminalInfo): boolean {
  if (info.status !== 'running') return false;
  return info.command !== null || (info.kind === 'task' && info.lastCommand === null);
}

const MAX_LABEL = 80;

/** How a running command is named to the person: its command line, else the script's name, else the title. */
export function commandLabel(info: TerminalInfo): string {
  const text = (info.command?.text ?? info.task ?? info.title).replace(/\s+/g, ' ').trim();
  return text.length > MAX_LABEL ? `${text.slice(0, MAX_LABEL - 1)}…` : text;
}

/**
 * Whether the label is what runs (the command line, or the script's name).
 * When the shell could not tell, the label is only the terminal's own name.
 */
export function commandNamed(info: TerminalInfo): boolean {
  return (info.command?.text ?? info.task ?? null) !== null;
}

export interface RunningCommand {
  readonly sessionId: string;
  readonly label: string;
  /** False when the label names the terminal, not the command. */
  readonly named: boolean;
}

/**
 * The close guard: the commands that closing these sessions would stop. Empty
 * means nothing is lost and the tab closes without a question. A session the
 * host does not know (undefined) holds nothing.
 */
export function runningCommands(
  infos: readonly (TerminalInfo | undefined)[],
): readonly RunningCommand[] {
  const running: RunningCommand[] = [];
  for (const info of infos) {
    if (info !== undefined && isBusy(info)) {
      running.push({ sessionId: info.id, label: commandLabel(info), named: commandNamed(info) });
    }
  }
  return running;
}

// ------------------------------------------------------- the tab in the strip

/** Exit codes of a program the person interrupted (Ctrl+C): not a failure. */
const INTERRUPTED = new Set([130, 0xc000013a, -1073741510]);

export function failed(exitCode: number | null): boolean {
  return exitCode !== null && exitCode !== 0 && !INTERRUPTED.has(exitCode);
}

/**
 * The state sign of a terminal tab: busy while anything runs in it; bad when a
 * shell exited with an error or its last command failed; nothing otherwise. A
 * shell the person ended themselves did not fail.
 */
export function tabMark(
  infos: readonly TerminalInfo[],
  endedByPerson: (sessionId: string) => boolean = () => false,
): TabMark {
  if (infos.some(isBusy)) return 'busy';
  const bad = infos.some((info) =>
    info.status === 'exited'
      ? failed(info.exitCode) && !endedByPerson(info.id)
      : failed(info.lastCommand?.exitCode ?? null),
  );
  return bad ? 'bad' : null;
}

const comparable = (path: string): string =>
  path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

const baseName = (path: string): string => {
  const trimmed = path.replace(/[\\/]+$/, '');
  const at = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  return at < 0 ? trimmed : trimmed.slice(at + 1) || trimmed;
};

/**
 * A folder as the tool row names it: relative to the thread's folder when it
 * is inside it, the thread folder's own name when it is that folder, and the
 * whole path anywhere else. `rootName`: what the thread's folder is called
 * when its own name says nothing (a thread's copy of a project).
 */
export function folderLabel(
  folder: string | null,
  root: string | null,
  rootName: string | null = null,
): string {
  if (folder === null || folder === '') return root === null ? '' : (rootName ?? baseName(root));
  if (root === null || root === '') return folder;
  const inside = comparable(folder);
  const base = comparable(root);
  if (inside === base) return rootName ?? baseName(root);
  if (inside.startsWith(`${base}/`)) {
    return folder.replace(/[\\/]+$/, '').slice(base.length + 1);
  }
  return folder;
}

/** The folder a session is in now, as far as the shell tells. */
export const folderOf = (info: TerminalInfo): string => info.currentCwd ?? info.cwd;

// ------------------------------------------------------------ to the message

/**
 * Selected terminal text as a fenced block for the message: line ends made
 * plain, the padding a terminal leaves at the end of lines removed, and a
 * fence longer than any run of backticks inside. Empty when nothing is left.
 */
export function fenced(selection: string): string {
  const body = selection
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/^\n+|\n+$/g, '');
  if (body === '') return '';
  let fence = '```';
  while (body.includes(fence)) fence += '`';
  return `${fence}\n${body}\n${fence}\n`;
}

// ------------------------------------------------------------------ failures

export type StartProblem = 'folder' | 'shell' | 'noShell' | 'tooMany' | 'spawn' | 'other';

/** Why a shell did not start, from the host's error code. */
export function startProblem(code: string | null): StartProblem {
  switch (code) {
    case 'terminal.invalid_cwd':
      return 'folder';
    case 'terminal.unknown_shell':
      return 'shell';
    case 'terminal.no_shell':
      return 'noShell';
    case 'terminal.too_many':
      return 'tooMany';
    case 'terminal.spawn_failed':
      return 'spawn';
    default:
      return 'other';
  }
}
