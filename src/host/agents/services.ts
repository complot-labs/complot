import type {
  Agent,
  AgentDraft,
  AgentStatus,
  AttentionItem,
  ConnectedApp,
  CreatePrimary,
} from '../../shared/agents';
import type { Presence } from '../../shared/notify';
import type { TeamPort } from '../goals/team';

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
  /** The room a conversation answers in, when it is a member's conversation for a room. */
  roomOfThread(threadId: string): string | null;
  /** The chief of staff whose open task a conversation works on, when it is one. */
  chiefOfThread?(threadId: string): string | null;
  /**
   * What the window reported about the person, as the notify domain heard it: the chief of
   * staff speaks first when the person is active.
   */
  heard?(presence: Presence): void;
  /**
   * The chief wrote this turn because it spoke first (a greeting): its end is not news of its
   * own, the greeting shows where it is said.
   */
  spokeFirst?(threadId: string, turnId: string | null): boolean;
  /** When a watch stopped looking on its own, while it still is stopped; `null` otherwise. */
  watchStopped?(id: string): number | null;
  /**
   * What the goals domain runs the chief's plans with, and gives agents: tools for their
   * sessions, what waits for the person, and how its plans stand when the chief asks.
   */
  readonly plans?: {
    readonly team: TeamPort;
    /** Toolsets by id, with their options, for an agent's next sessions. */
    addTools(source: (agent: Agent) => Readonly<Record<string, unknown>>): void;
    toolsChanged(agentId: string): void;
    addAttention(source: () => readonly AttentionItem[]): void;
    attentionMoved(): void;
    /** A tool's sign-in or its plan's limit changed. */
    onToolsChange(hear: () => void): void;
    setLines(lines: (agentId: string) => readonly string[]): void;
    /** How much an agent's own tool may do without asking (`access.ts`), and a tool's controls within it. */
    access(agent: Agent): Promise<number>;
    /** Makes a chief of staff from the app's template. */
    createChief(input: CreatePrimary): Promise<Agent>;
    create(draft: AgentDraft): Promise<Agent>;
    grantApp(appId: string, agentId: string): void;
    apps(): readonly ConnectedApp[];
  };
  /** An agent was created, changed (`agent`) or deleted (`agent: null`). Returns the remover. */
  subscribe(
    listener: (event: { readonly id: string; readonly agent: Agent | null }) => void,
  ): () => void;
}

/**
 * Notifications moved to the notify domain (`src/shared/notify.ts`); the
 * names stay here so the agents domain keeps importing them from this file.
 */
export type { Notification, NotifyService } from '../../shared/notify';
