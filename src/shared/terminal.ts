import type { RunScript } from './projects';
import { choice, flag, integer, text } from './setting';

/**
 * The terminal domain: real Windows shells through ConPTY, owned by the host so
 * a running command survives closing the window. The renderer attaches to a
 * session, receives one serialized snapshot of its screen and scrollback, then
 * the live stream; it acknowledges what it processed so a flood cannot grow
 * memory (the host pauses the shell's output when a window falls behind).
 */

export const terminalSettings = {
  /** Shell id from `terminal.shells` (`pwsh`, `powershell`, `cmd`, `gitbash`, `wsl:<distro>`); empty = the first available. */
  shell: text('', 200),
  /** Extra arguments for the shell, parsed like a command line. */
  shellArgs: text('', 1000),
  /** Environment additions, one `NAME=value` per line. */
  env: text('', 4000),
  /** Lines kept above the screen, in the host and in the view. */
  scrollback: integer(5000, { min: 500, max: 100_000 }),
  /** Font family of the view; empty = the design's monospace family. */
  fontFamily: text('', 200),
  fontSize: integer(13, { min: 8, max: 32 }),
  /** Line height in pixels. */
  lineHeight: integer(18, { min: 10, max: 64 }),
  cursorStyle: choice(['bar', 'block', 'underline'], 'bar'),
  copyOnSelect: flag(false),
  rightClickPaste: flag(true),
  bell: choice(['off', 'visual'], 'visual'),
  /** The terminals that ran when the app closed come back by themselves, with their conversations. */
  resumeOnOpen: flag(true),
};

export type ShellKind = 'pwsh' | 'powershell' | 'cmd' | 'gitbash' | 'wsl';

/** A shell found on this machine. */
export interface ShellInfo {
  /** Stable id: the kind, or `wsl:<distro>` for a WSL distribution. */
  readonly id: string;
  readonly kind: ShellKind;
  /** Display name, as the shell or distribution calls itself (never translated). */
  readonly label: string;
  readonly path: string;
  /** Whether the app can inject its session-only prompt hook (cwd, command marks). */
  readonly integration: boolean;
}

export type TerminalKind = 'shell' | 'task';

export interface TerminalCommand {
  /** The command line as the shell reported it; null when it could not be read. */
  readonly text: string | null;
  readonly startedAt: number;
}

export interface FinishedCommand {
  readonly text: string | null;
  /** Null when the shell does not report exit codes (Command Prompt). */
  readonly exitCode: number | null;
  readonly startedAt: number;
  readonly endedAt: number;
}

export interface TerminalInfo {
  readonly id: string;
  /** The given title, or the task name, or the shell's label. */
  readonly title: string;
  readonly shellId: string;
  readonly kind: TerminalKind;
  /** The script name when `kind` is `task`. */
  readonly task: string | null;
  /** Free tag of whoever opened it (a thread or project id). */
  readonly owner: string | null;
  /** The folder it started in. */
  readonly cwd: string;
  /** The folder the shell is in now (shell integration); null when unknown. */
  readonly currentCwd: string | null;
  readonly pid: number;
  readonly cols: number;
  readonly rows: number;
  readonly status: 'running' | 'exited';
  /** Exit code of the shell itself once it exited. */
  readonly exitCode: number | null;
  /** Whether the shell reports prompts and commands (the injected hook is active). */
  readonly integration: boolean;
  /** The foreground command, while one runs. */
  readonly command: TerminalCommand | null;
  readonly lastCommand: FinishedCommand | null;
  /** Local server addresses printed in the output, oldest first. */
  readonly urls: readonly string[];
  readonly createdAt: number;
}

export interface CreateTerminal {
  /** Absolute path of an existing folder; default = the person's home folder. */
  readonly cwd?: string;
  /** Shell id; default = the `terminal.shell` setting, then the first available. */
  readonly shellId?: string;
  readonly cols?: number;
  readonly rows?: number;
  /** A command line to run once the shell is ready. */
  readonly command?: string;
  readonly title?: string;
  readonly owner?: string;
}

export interface RunScriptParams {
  /** The project folder. */
  readonly root: string;
  readonly name: string;
  readonly owner?: string;
  readonly cols?: number;
  readonly rows?: number;
}

export interface TerminalSnapshot {
  readonly info: TerminalInfo;
  /** Serialized screen and scrollback: write it to a fresh emulator. */
  readonly snapshot: string;
  /** Output offset the snapshot covers; live chunks continue after it. */
  readonly seq: number;
}

export interface TerminalOutput {
  readonly id: string;
  readonly data: string;
  /** Output offset at the end of `data` (characters since the session started). */
  readonly seq: number;
}

/** RPC contract of the terminal domain. */
export interface TerminalDomain {
  methods: {
    shells: {
      params: undefined;
      result: { readonly shells: readonly ShellInfo[]; readonly defaultId: string | null };
    };
    create: { params: CreateTerminal; result: TerminalInfo };
    list: { params: { readonly owner?: string }; result: readonly TerminalInfo[] };
    /** Starts streaming `output` for this session to the calling window. */
    attach: { params: { readonly id: string }; result: TerminalSnapshot };
    detach: { params: { readonly id: string }; result: void };
    write: { params: { readonly id: string; readonly data: string }; result: void };
    /** Applies a size; returns the size now in effect (unchanged sizes are not re-sent to the shell). */
    resize: {
      params: { readonly id: string; readonly cols: number; readonly rows: number };
      result: { readonly cols: number; readonly rows: number };
    };
    /** The calling window processed output up to `seq`. */
    ack: { params: { readonly id: string; readonly seq: number }; result: void };
    rename: { params: { readonly id: string; readonly title: string }; result: TerminalInfo };
    /** Forgets the lines kept above the prompt line, so a window that attaches later does not get them back. */
    clear: { params: { readonly id: string }; result: void };
    /** Ends the shell and everything it started; the session stays listed as exited. */
    kill: { params: { readonly id: string }; result: void };
    /** Kills if needed and forgets the session. */
    close: { params: { readonly id: string }; result: void };
    /** The project's run scripts (its own list, else those found in its manifest). */
    scripts: { params: { readonly root: string }; result: readonly RunScript[] };
    /** Runs a script by name as a task session in the default shell. */
    runScript: { params: RunScriptParams; result: TerminalInfo };
  };
  events: {
    output: TerminalOutput;
    /** Anything in a session's info changed (title, cwd, command, urls, size, status). */
    changed: TerminalInfo;
    exited: { readonly id: string; readonly exitCode: number | null };
    removed: { readonly id: string };
  };
}

/** Prefix of the private OSC sequences the injected prompt hooks emit. */
export const SHELL_MARK_OSC = 6973;

/**
 * What both emulators (the host's and the view's) are told about the
 * pseudo-console. The ConPTY that ships with node-pty behaves like a current
 * Windows build whatever Windows runs it: lines reflow on resize and no
 * wrapping heuristics are needed.
 */
export const PTY_PROFILE = { backend: 'conpty', buildNumber: 22621 } as const;

/**
 * The line being typed reflows with the others, as the pseudo-console reflows it: left as it
 * was, a terminal made narrower loses the end of it for good, and what the shell writes next
 * lands on another row.
 */
export const REFLOW_CURSOR_LINE = true;

/** How long a terminal opened with a command may take to begin it (its shell starts first). */
const BEGINS_MS = 15_000;

/**
 * A command runs in it now, or the one it was opened with has not begun yet. Asked of a terminal
 * that was opened to run something: a server on its way is not a server that stopped.
 */
export function atWork(
  info: Pick<TerminalInfo, 'status' | 'command' | 'lastCommand' | 'kind' | 'createdAt'>,
  now = Date.now(),
): boolean {
  if (info.status !== 'running') return false;
  if (info.command !== null) return true;
  return info.lastCommand === null && (info.kind === 'task' || now - info.createdAt < BEGINS_MS);
}
