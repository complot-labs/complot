import type { Agent, AgentStatus, Delegation } from '../../shared/agents';
import type { PolicyMode } from '../../shared/browser';

/** What an agent's tool makes its work wait for: its plan's limit, or the person signing in. */
export interface Wait {
  readonly for: 'limit' | 'signIn';
  readonly until: number | null;
}

export interface HandOut {
  readonly chiefId: string;
  /** The conversation that leads the plan. */
  readonly fromThreadId: string;
  readonly agentId: string;
  /** The task as a person reads it. */
  readonly said: string;
  /** The task as the agent's tool gets it. */
  readonly text: string;
  /** The level the turn that asked for it worked at: its owner's turn is never looser. */
  readonly level: PolicyMode;
  /** The delegation it goes on with, in the same conversation; `null`: a fresh task. */
  readonly follows: string | null;
}

/**
 * The agents domain as a plan needs it. A plan's task is a delegation like any other (the same
 * conversation, the same level, never more than its sender's), except that its end is the
 * plan's: the chief is not woken by it, and its conversation gets no event for it.
 */
export interface TeamPort {
  agents(): readonly Agent[];
  get(id: string): Agent | null;
  status(id: string): AgentStatus | null;
  waitOf(id: string): Wait | null;
  /** Hands a plan's task over. Throws the domain's refusal when the agent cannot take it. */
  handOut(input: HandOut): Promise<Delegation>;
  /** Takes a plan's task back: out of the queue, or its turn stopped. */
  takeBack(delegationId: string): Promise<void>;
  delegation(id: string): Delegation | null;
  /** The level the turn that runs in an agent's conversation works at (`agents/steered.ts`). */
  levelNow(agentId: string, threadId: string | null): Promise<PolicyMode>;
  /** What is about to be sent under this id was asked at this level. */
  askedAt(id: string, level: PolicyMode): void;
}
