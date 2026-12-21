/**
 * Codex's sub-agents, as its app-server reports them (checked on 0.177.4).
 *
 * A `collabAgentToolCall` item with the tool `spawnAgent` starts a sub-agent
 * on a thread of its own (`receiverThreadIds`). That call ends as soon as the
 * agent exists; how the agent goes on arrives later, on the calls that wait
 * for it, write to it or close it, as `agentsStates` by the agent's thread:
 * `pendingInit` and `running` while it works, then `completed`, `errored`,
 * `interrupted`, `shutdown` or `notFound`, with its last message.
 *
 * So the starting call is held open while its agent works and closed with the
 * agent's end and last message: the thread sees the sub-agent at work, not
 * the instant it took to start it.
 */
import type { ToolCall } from '../../../../shared/sessions.ts';
import type { ThreadItem } from './protocol.ts';
import type { ToolEvent } from './tools.ts';

type CollabItem = Extract<ThreadItem, { type: 'collabAgentToolCall' }>;

const AT_WORK = new Set(['pendingInit', 'running']);
const ENDED_WELL = new Set(['completed', 'shutdown']);

export class CodexAgents {
  /** A sub-agent's thread → the id of the call that started it. */
  readonly #starter = new Map<string, string>();
  /** A starting call's id → that call as last emitted. */
  readonly #calls = new Map<string, ToolCall>();

  /** Whether an agent it started is still at work. */
  get working(): boolean {
    return [...this.#calls.values()].some((call) => call.status === 'running');
  }

  /** The tool events for one collab item: its own, and the starting calls whose agent moved on. */
  events(item: CollabItem, own: readonly ToolEvent[], now: number): ToolEvent[] {
    // A tool that reports no states: its calls are shown as they are.
    if (item.agentsStates === undefined) return [...own];
    const states = item.agentsStates;
    if (item.tool === 'spawnAgent') {
      return own.map((event) => {
        const threads = item.receiverThreadIds ?? [];
        for (const thread of threads) this.#starter.set(thread, event.id);
        const state = threads.length > 0 ? states[threads[0] ?? ''] : undefined;
        const tool = this.#held(event.tool, state, now);
        this.#calls.set(event.id, tool);
        return { ...event, tool };
      });
    }
    const out = [...own];
    for (const [thread, state] of Object.entries(states)) {
      const id = this.#starter.get(thread);
      const before = id === undefined ? undefined : this.#calls.get(id);
      if (id === undefined || before === undefined || before.status !== 'running') continue;
      const tool = this.#held(before, state, now);
      if (tool === before) continue;
      this.#calls.set(id, tool);
      out.push({ id, tool });
    }
    return out;
  }

  /** The starting call as its agent's state says: open while it works, closed with its end. */
  #held(
    call: ToolCall,
    state: { readonly status: string; readonly message: string | null } | undefined,
    now: number,
  ): ToolCall {
    // A start that failed is its own outcome.
    if (call.status === 'failed' || call.status === 'denied') return call;
    if (state === undefined || AT_WORK.has(state.status)) {
      if (call.status === 'running' && call.endedAt === null) return call;
      return { ...call, status: 'running', endedAt: null };
    }
    const output = state.message?.trim() ? state.message.trim() : null;
    const detail =
      call.detail?.type === 'generic' && output !== null ? { ...call.detail, output } : call.detail;
    return {
      ...call,
      status: ENDED_WELL.has(state.status) ? 'done' : 'failed',
      endedAt: call.endedAt ?? now,
      detail,
    };
  }
}
