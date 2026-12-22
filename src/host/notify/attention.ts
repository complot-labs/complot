/**
 * What is working and what waits for the person, across Code threads, the
 * coding tools in terminals and agents: the tray's menu and tooltip, and the taskbar badge's count.
 * Agent conversations are counted once, through their agent's state.
 */
import type { AgentState } from '../../shared/agents';
import type { Attention, AttentionEntry } from '../../shared/notify';
import type { ThreadState } from '../../shared/sessions';

interface ThreadEntry {
  readonly label: string;
  readonly state: ThreadState;
  readonly updatedAt: number;
}

interface AgentEntry {
  readonly label: string;
  readonly state: AgentState;
  readonly threadId: string | null;
  readonly order: number;
}

interface DeskEntry {
  readonly label: string;
  readonly state: 'working' | 'needs';
  readonly updatedAt: number;
}

export class AttentionBook {
  readonly #threads = new Map<string, ThreadEntry>();
  readonly #desk = new Map<string, DeskEntry>();
  readonly #agents = new Map<string, AgentEntry>();
  #last = '';
  readonly #onChange: (attention: Attention) => void;

  constructor(onChange: (attention: Attention) => void) {
    this.#onChange = onChange;
  }

  /** A Code thread: pass `null` when it was removed or archived. */
  thread(id: string, entry: ThreadEntry | null): void {
    if (entry === null) this.#threads.delete(id);
    else this.#threads.set(id, entry);
    this.#changed();
  }

  /** A coding tool in a terminal: pass `null` when it neither works nor waits. */
  desk(id: string, entry: DeskEntry | null): void {
    if (entry === null) this.#desk.delete(id);
    else this.#desk.set(id, entry);
    this.#changed();
  }

  agent(id: string, entry: AgentEntry | null): void {
    if (entry === null) this.#agents.delete(id);
    else this.#agents.set(id, entry);
    this.#changed();
  }

  snapshot(): Attention {
    const working: AttentionEntry[] = [];
    const needsYou: AttentionEntry[] = [];
    const threads = [...this.#threads].sort((a, b) => b[1].updatedAt - a[1].updatedAt);
    for (const [id, entry] of threads) {
      const item: AttentionEntry = {
        key: `thread:${id}`,
        label: entry.label,
        target: { kind: 'thread', threadId: id },
      };
      if (entry.state === 'waiting') needsYou.push(item);
      else if (entry.state === 'running') working.push(item);
    }
    const terminals = [...this.#desk].sort((a, b) => b[1].updatedAt - a[1].updatedAt);
    for (const [id, entry] of terminals) {
      const item: AttentionEntry = {
        key: `desk:${id}`,
        label: entry.label,
        target: { kind: 'desk', id },
      };
      (entry.state === 'needs' ? needsYou : working).push(item);
    }
    const agents = [...this.#agents].sort((a, b) => a[1].order - b[1].order);
    for (const [id, entry] of agents) {
      const item: AttentionEntry = {
        key: `agent:${id}`,
        label: entry.label,
        target: { kind: 'agent', agentId: id, threadId: entry.threadId },
      };
      if (entry.state === 'waiting') needsYou.push(item);
      else if (entry.state === 'working') working.push(item);
    }
    return { working, needsYou };
  }

  #changed(): void {
    const next = this.snapshot();
    const signature = JSON.stringify(next);
    if (signature === this.#last) return;
    this.#last = signature;
    this.#onChange(next);
  }
}
