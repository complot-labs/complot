import type { Agent, AgentStatus } from '../../shared/agents';

/**
 * The agents domain as other host domains use it (`ctx.service('agents')`).
 * The files domain reads each agent's workspace from here: the folder lives
 * under the data folder and holds what the agent keeps.
 */
export interface AgentsService {
  list(): readonly Agent[];
  get(id: string): Agent | null;
  /** Every agent's workspace folder, by agent id. */
  workspaces(): ReadonlyMap<string, string>;
  status(id: string): AgentStatus | null;
  /** An agent was created, changed (`agent`) or deleted (`agent: null`). Returns the remover. */
  subscribe(
    listener: (event: { readonly id: string; readonly agent: Agent | null }) => void,
  ): () => void;
}

/** A notification for the person while they are away from the conversation. */
export interface Notification {
  readonly title: string;
  readonly body: string;
  /** What a click opens: an agent's conversation. */
  readonly agentId: string | null;
  readonly threadId: string | null;
  readonly urgency: 'normal' | 'high';
}

/**
 * Notifies the person (`ctx.service('notify')`). Provided by the domain that
 * owns notifications; until one does, agents say notifications are not
 * available instead of pretending they were sent.
 */
export interface NotifyService {
  /** Resolves `false` when the person turned notifications off. */
  notify(notification: Notification): Promise<boolean>;
}
