import type { FileChange } from '../../../../shared/git';
import type { SessionControl } from '../../../../shared/sessions';
import type { TerminalInfo } from '../../../../shared/terminal';

/**
 * What the Environment tab draws, as plain data: nothing here knows React, the
 * host or a store. Each card is built only from what the app really knows.
 */

/** Files listed under the totals; the totals row opens them all. */
export const FILES_SHOWN = 6;
/** Sub-agents listed, the latest ones. */
export const AGENTS_SHOWN = 8;

export interface LineTotals {
  readonly added: number;
  readonly removed: number;
}

/** Lines added and removed in one file, staged and not staged together. */
export function fileLines(file: FileChange): LineTotals {
  return {
    added: (file.stagedLines?.added ?? 0) + (file.unstagedLines?.added ?? 0),
    removed: (file.stagedLines?.removed ?? 0) + (file.unstagedLines?.removed ?? 0),
  };
}

/** The name the tool gives the chosen model, or null when it has no model control. */
export function modelLabel(controls: readonly SessionControl[]): string | null {
  const model = controls.find((control) => control.role === 'model');
  if (model === undefined) return null;
  return model.options.find((option) => option.id === model.value)?.label ?? null;
}

/** A thread's own shells that are still alive, oldest first. */
export function threadTerminals(
  sessions: ReadonlyMap<string, TerminalInfo>,
  threadId: string,
): TerminalInfo[] {
  return [...sessions.values()]
    .filter((info) => info.owner === threadId && info.status === 'running')
    .sort((a, b) => a.createdAt - b.createdAt);
}

/** A local address as a row names it: `localhost:5173`, a path only when it has one. */
export function addressLabel(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.host === '') return null;
  const path = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
  return `${parsed.host}${path}`;
}

export interface LiveAddress {
  readonly sessionId: string;
  readonly url: string;
  readonly label: string;
}

/**
 * The addresses the thread's shells serve now: the latest one each printed, while the command
 * that printed it still runs. A shell that does not report its commands cannot say when a
 * server stopped, so its latest address stands while the shell lives.
 */
export function liveAddresses(terminals: readonly TerminalInfo[]): LiveAddress[] {
  const seen = new Set<string>();
  const out: LiveAddress[] = [];
  for (const info of terminals) {
    if (info.integration && info.command === null) continue;
    const url = info.urls.at(-1);
    if (url === undefined) continue;
    const label = addressLabel(url);
    if (label === null || seen.has(label)) continue;
    seen.add(label);
    out.push({ sessionId: info.id, url, label });
  }
  return out;
}

/** What a terminal row reads: the command it runs, else its own name. */
export function terminalLabel(info: TerminalInfo): string {
  const command = info.command?.text?.trim();
  return command === undefined || command === '' ? info.title : command;
}
