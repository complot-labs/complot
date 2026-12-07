/**
 * The tools' own commands (`/name`), as each session reports them.
 *
 * A thread offers what its own session reported. Before that (a thread not
 * started yet, or one whose tool has not been started since the app did), it
 * offers the last list that tool reported for any thread: kept per tool, in
 * the database, so it survives a restart. A tool that never reported one
 * offers none.
 */

import type { ProviderId, ToolCommand } from '../../../shared/sessions';
import type { SessionStore } from './store';

/** More than any tool lists; a longer list is cut, never refused. */
const MAX_COMMANDS = 400;
const MAX_NAME = 80;
const MAX_DESCRIPTION = 300;
const TYPABLE = /^\S+( \(MCP\))?$/;

/**
 * What a driver reported, made safe to keep and to show: names as the tool
 * wrote them without a leading slash, nothing blank, no name twice (the first
 * stays), descriptions on one line and bounded.
 */
export function cleanCommands(reported: readonly ToolCommand[]): ToolCommand[] {
  const out: ToolCommand[] = [];
  const seen = new Set<string>();
  for (const command of reported) {
    if (out.length >= MAX_COMMANDS) break;
    if (typeof command?.name !== 'string') continue;
    const name = command.name.trim().replace(/^\/+/, '');
    // A name with a space cannot be typed after the slash, except a server's (" (MCP)").
    if (name === '' || name.length > MAX_NAME || !TYPABLE.test(name) || seen.has(name)) continue;
    seen.add(name);
    const raw = typeof command.description === 'string' ? command.description : '';
    const line = raw.replace(/\s+/g, ' ').trim();
    const description =
      line === ''
        ? null
        : line.length > MAX_DESCRIPTION
          ? `${line.slice(0, MAX_DESCRIPTION - 1)}…`
          : line;
    out.push({ name, description });
  }
  return out;
}

function same(a: readonly ToolCommand[] | null, b: readonly ToolCommand[]): boolean {
  if (a === null || a.length !== b.length) return false;
  return a.every(
    (command, index) =>
      command.name === b[index]?.name && command.description === b[index]?.description,
  );
}

export class CommandBook {
  readonly #store: SessionStore;
  readonly #threads = new Map<string, readonly ToolCommand[]>();
  readonly #tools = new Map<ProviderId, readonly ToolCommand[] | null>();

  constructor(store: SessionStore) {
    this.#store = store;
  }

  /** The thread's own list, else its tool's last one, else none. */
  of(providerId: ProviderId, threadId: string | null): readonly ToolCommand[] {
    if (threadId !== null) {
      const own = this.#threads.get(threadId);
      if (own !== undefined) return own;
    }
    return this.#tool(providerId) ?? [];
  }

  /** A session reported its list. True when what a thread of that tool offers changed. */
  report(providerId: ProviderId, threadId: string, reported: readonly ToolCommand[]): boolean {
    const list = cleanCommands(reported);
    const before = this.#threads.get(threadId) ?? null;
    this.#threads.set(threadId, list);
    const tool = this.#tool(providerId);
    if (!same(tool, list)) {
      this.#tools.set(providerId, list);
      this.#store.setProviderCommands(providerId, list);
      return true;
    }
    return !same(before, list);
  }

  forget(threadId: string): void {
    this.#threads.delete(threadId);
  }

  #tool(providerId: ProviderId): readonly ToolCommand[] | null {
    if (!this.#tools.has(providerId)) {
      this.#tools.set(providerId, this.#store.providerCommands(providerId));
    }
    return this.#tools.get(providerId) ?? null;
  }
}
