import { type ChildProcess, spawn } from 'node:child_process';
import { killProcessTree } from '../lifecycle';

/**
 * Process hygiene for the Claude driver: every process is the real
 * executable, hidden, never detached, and stopped together with its whole
 * tree by the PID we started (never by name).
 */

/**
 * Variables a running Claude Code session sets for the programs it starts.
 * They describe the session that launched Complot (when it was started from
 * one), not the person's configuration, and would make the tool we start
 * think it is a child of that session.
 */
const INHERITED_SESSION_MARKERS = [
  'CLAUDECODE',
  'CLAUDE_PID',
  'CLAUDE_EFFORT',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_CHILD_NOTES_DIR',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_BRIDGE_SESSION_ID',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS',
  'CLAUDE_CODE_SSE_PORT',
];

/**
 * Claude Code's own switch for its updater (`DISABLE_AUTOUPDATER`, in its settings' list of
 * variables; 2.1.346 ships a native updater that installs a new version by itself). An
 * update is the person's to start, from Tools: every start of the tool carries it.
 */
export const CLAUDE_NO_UPDATE: Readonly<Record<string, string>> = { DISABLE_AUTOUPDATER: '1' };

/** The environment for the tool: the app's own, minus another session's markers, plus extras. */
export function toolEnvironment(
  extra: Readonly<Record<string, string>> = {},
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (INHERITED_SESSION_MARKERS.includes(key.toUpperCase())) continue;
    if (key.toUpperCase().startsWith('COMPLOT_')) continue;
    env[key] = value;
  }
  return { ...env, ...extra, ...CLAUDE_NO_UPDATE };
}

/**
 * Stops a process and everything it started, and resolves once it has exited.
 * Only for PIDs this process spawned.
 */
export function killTree(child: ChildProcess): Promise<void> {
  return killProcessTree(child);
}

export interface RunResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * Runs the tool once (`--version`, `auth status`, `--help`), hidden, with a hard
 * time limit. An abort stops its tree; the promise then rejects once it is gone.
 */
export function runOnce(
  executable: string,
  args: readonly string[],
  options: {
    timeoutMs: number;
    cwd?: string;
    signal?: AbortSignal;
    /** Over the inherited environment: an added account's home. */
    env?: Readonly<Record<string, string>>;
  },
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new Error(`${args.join(' ')} was stopped`));
      return;
    }
    const child = spawn(executable, args, {
      cwd: options.cwd,
      env: toolEnvironment(options.env),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const cap = 1024 * 1024;
    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < cap) stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < cap) stderr += chunk.toString('utf8');
    });
    const timer = setTimeout(() => {
      void killTree(child);
      reject(new Error(`${args.join(' ')} did not finish in ${options.timeoutMs} ms`));
    }, options.timeoutMs);
    const stop = () => void killTree(child);
    options.signal?.addEventListener('abort', stop, { once: true });
    child.once('error', (error) => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', stop);
      reject(error);
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', stop);
      if (options.signal?.aborted) reject(new Error(`${args.join(' ')} was stopped`));
      else resolve({ code, stdout, stderr });
    });
  });
}

/** Removes anything that looks like an email address from text shown to the person. */
export function maskEmails(text: string): string {
  return text.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]');
}
