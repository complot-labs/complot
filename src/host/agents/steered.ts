/**
 * Turns another agent started. What an agent asks of another is not the person's word: a careful
 * agent that read a hostile page could otherwise have one that asks nothing act for it. So a turn
 * started by another agent's request (a message, a task, a mention in a room) works at the
 * stricter of two levels: the receiver's, and the one its sender worked at when it asked, which
 * may itself be stricter than the sender's own.
 *
 * What only comes back (a reply, a task's answer, the person's late answer to an ask) asks for
 * nothing new: its turn goes on with the work before it, at that work's level. So does what a
 * thread of Code made for the agent. A plan that wakes the chief works at the level the plan was
 * asked at (`host/goals`), however long ago that was.
 */
import type { PolicyMode } from '../../shared/browser';
import type { Item, ItemOp, MessageOrigin } from '../../shared/sessions';
import { clampBrowser } from './access';

/** What one agent asked of another: who, and the message, task or room message it asked with. */
export interface AgentRequest {
  readonly agentId: string;
  readonly id: string;
}

type UserItem = Extract<Item, { kind: 'user' }>;

/** Requests whose level is kept at once; the oldest is let go past it. */
const KEPT = 500;

function requestOf(origin: MessageOrigin | null): AgentRequest | null {
  if (origin?.kind === 'room') {
    return origin.agentId === null
      ? null
      : { agentId: origin.agentId, id: origin.messageId ?? origin.agentId };
  }
  // Kept with the plan and said again before each wake; without it, the strictest.
  if (origin?.kind === 'goal') return { agentId: '', id: origin.goalId };
  if (origin?.kind !== 'agent') return null;
  const about = origin.about ?? null;
  if (about !== null && about.direction !== 'message' && about.direction !== 'task') return null;
  return { agentId: origin.agentId, id: about?.id ?? origin.agentId };
}

/** A message that brings something back: its turn goes on with the work before it. */
function goesOn(origin: MessageOrigin | null): boolean {
  return (
    origin?.kind === 'answer' ||
    origin?.kind === 'code' ||
    (origin?.kind === 'agent' && requestOf(origin) === null)
  );
}

export class SteeredTurns {
  readonly #levelOf: (agentId: string) => Promise<PolicyMode>;
  readonly #items: (threadId: string) => readonly Item[];
  /** The level each request was made at, by its id. */
  readonly #made = new Map<string, PolicyMode>();
  /** The conversations whose last turn works on requests of agents, with that turn. */
  readonly #turns = new Map<
    string,
    { readonly turnId: string; readonly by: ReadonlyMap<string, AgentRequest> }
  >();

  constructor(host: {
    /** The level an agent works at now (the strictest when it is gone). */
    readonly levelOf: (agentId: string) => Promise<PolicyMode>;
    /** The last items of a conversation, oldest first. */
    readonly items: (threadId: string) => readonly Item[];
  }) {
    this.#levelOf = host.levelOf;
    this.#items = host.items;
  }

  /** An agent asks something of another, at the level it works at now. Before it is sent. */
  made(id: string, level: PolicyMode): void {
    this.#made.set(id, level);
    const oldest = this.#made.keys().next().value;
    if (this.#made.size > KEPT && oldest !== undefined) this.#made.delete(oldest);
  }

  /** Items of an agent's conversation: the messages that start its turns, or join one. */
  itemsChanged(threadId: string, ops: readonly ItemOp[]): void {
    for (const op of ops) {
      if (op.op !== 'add' || op.item.kind !== 'user') continue;
      if (!this.#turns.has(threadId) && goesOn(op.item.origin ?? null)) {
        // After a restart: what this goes on with, from the conversation itself.
        for (const item of this.#items(threadId))
          if (item.kind === 'user') this.#said(threadId, item);
      }
      this.#said(threadId, op.item);
    }
  }

  #said(threadId: string, { turnId, origin = null }: UserItem): void {
    if (turnId === null) return;
    const turn = this.#turns.get(threadId);
    const request = requestOf(origin);
    // What the person adds to a turn does not make the rest of it theirs.
    const kept = turn !== undefined && (turn.turnId === turnId || goesOn(origin)) ? turn.by : [];
    const by = new Map(kept);
    if (request !== null) by.set(request.id, request);
    if (by.size === 0) this.#turns.delete(threadId);
    else this.#turns.set(threadId, { turnId, by });
  }

  /** The level of the turn that runs in a conversation, for an agent whose own level is `own`. */
  async level(threadId: string | null, own: PolicyMode): Promise<PolicyMode> {
    let level = own;
    const turn = threadId === null ? undefined : this.#turns.get(threadId);
    for (const request of turn?.by.values() ?? []) level = await this.under(request, level);
    return level;
  }

  /** The stricter of `own` and the level a request was made at (after a restart, its sender's). */
  async under(request: AgentRequest, own: PolicyMode): Promise<PolicyMode> {
    return clampBrowser(own, this.#made.get(request.id) ?? (await this.#levelOf(request.agentId)));
  }
}
