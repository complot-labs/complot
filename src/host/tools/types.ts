import type { GrantInfo, ToolActivity, ToolsetInfo } from '../../shared/tools';
import type { ToolServerRef } from '../sessions/driver';
import type { RelaySpec } from './relay';
import type { RemoteApp } from './remote';

/**
 * The tool hub as other host domains use it (`ctx.service('tools')`).
 *
 * A domain registers a toolset once at setup. A caller that opens a session
 * (the sessions engine through a contributor, the agents domain) asks for a
 * grant naming the toolsets and their options, hands `grant.servers` to the
 * driver, and revokes the grant when the session ends. Nothing else is needed
 * to add a toolset.
 */
export interface ToolsService {
  /** Adds a toolset. Returns the remover. Ids are unique. */
  register<O>(toolset: ToolsetDefinition<O>): () => void;
  /**
   * A token for one session, mapped to exactly one context and one list of
   * toolsets. Granting the same `sessionKey` again revokes the previous grant.
   * Starts the server on first use.
   */
  grant(request: GrantRequest): Promise<ToolGrant>;
  /** Revokes the grant of a session, if any. In-flight calls are aborted. */
  revoke(sessionKey: string): void;
  /** The live grant of a session, if any. */
  grantOf(sessionKey: string): GrantInfo | null;
  /**
   * The tools a session may call, with their schemas: for a caller that runs
   * its own model loop and offers them as native function tools.
   */
  tools(sessionKey: string): readonly ToolDescriptor[];
  /**
   * Calls a tool in process, through the same checks and the same activity
   * log as a call over the server. For the same callers as `tools`.
   */
  call(
    sessionKey: string,
    toolset: string,
    tool: string,
    input: unknown,
    signal?: AbortSignal,
  ): Promise<ToolResult>;
  toolsets(): readonly ToolsetInfo[];
  grants(): readonly GrantInfo[];
  activity(params: {
    readonly sessionKey: string | null;
    readonly limit: number;
    readonly beforeId: number | null;
  }): readonly ToolActivity[];
}

/** A JSON Schema for a tool's input: an object schema in the small subset the hub checks. */
export interface ObjectSchema {
  readonly type: 'object';
  readonly properties: Readonly<Record<string, PropertySchema>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: false;
  /**
   * Arguments of an earlier shape: still taken (a conversation that goes on learned them),
   * never offered (`offered` in `schema.ts`).
   */
  readonly unlisted?: Readonly<Record<string, PropertySchema>>;
  /** Takes any argument: another tool's own inputs, which that tool checks. */
  readonly open?: true;
}

export type PropertySchema =
  | {
      readonly type: 'string';
      readonly description?: string;
      readonly enum?: readonly string[];
      readonly maxLength?: number;
      /** An earlier shape of this argument: still taken, never offered. */
      readonly also?: ObjectSchema;
    }
  | {
      readonly type: 'integer' | 'number';
      readonly description?: string;
      readonly minimum?: number;
      readonly maximum?: number;
    }
  | { readonly type: 'boolean'; readonly description?: string }
  | {
      readonly type: 'array';
      readonly description?: string;
      readonly items: PropertySchema;
      readonly maxItems?: number;
    }
  | ObjectSchema;

export type ToolContent =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'image'; readonly data: string; readonly mimeType: string };

export interface ToolResult {
  readonly content: readonly ToolContent[];
  readonly isError?: boolean;
  /**
   * One short line naming what the call acted on, for the activity log: a
   * site, an element's role and name, a tab. Never page text or secrets.
   */
  readonly target?: string | null;
  /** Set when the policy or the person refused the call. */
  readonly denied?: boolean;
}

/** Thrown by a tool to fail with a message the model can act on. */
export class ToolError extends Error {
  override readonly name = 'ToolError';
  readonly target: string | null;
  readonly denied: boolean;

  constructor(message: string, options?: { target?: string | null; denied?: boolean }) {
    super(message);
    this.target = options?.target ?? null;
    this.denied = options?.denied ?? false;
  }
}

export interface ApprovalRequest {
  /** One line, in the app's words: "Open shop.example?" */
  readonly title: string;
  /** What exactly will happen, when it helps the person decide. */
  readonly detail: string | null;
  /**
   * The arguments of the action, when it is a tool's: shown as labelled lines
   * (`argumentLines`), never as code. `detail` stays for a handler that has no lines.
   */
  readonly input?: unknown;
  /** The site the action touches: `https://shop.example`. */
  readonly origin: string | null;
  /**
   * What the ask is for, the same for the same action on the same thing
   * (`navigate https://shop.example`): while one is open, the same ask joins
   * it instead of asking again. Without it the title and origin say it.
   */
  readonly key?: string;
  /**
   * The site an "Always allow" covers, as the person reads it (`shop.example`);
   * without it the card offers no "always" (an order, a sign-in, an app's action).
   */
  readonly site?: string | null;
  /** `spend`: money moves; the card says what, from whom and the total, and never offers "always". */
  readonly kind?: 'site' | 'act' | 'spend';
  /** The full address the title names by its site: one hover away, not on the card. */
  readonly address?: string | null;
  /**
   * An allow covers the same request again within the same task, in every conversation working
   * on it (a site opened again, an ordinary form). Acting for the person never is: two messages
   * behind one button look alike on the card.
   */
  readonly repeatable?: boolean;
}

export type ApprovalDecision = 'allow' | 'allowForSite' | 'deny';

export type ApprovalHandler = (
  request: ApprovalRequest,
  signal: AbortSignal,
) => Promise<ApprovalDecision>;

export interface GrantRequest {
  /** Stable per session: `thread:<id>`, `agent:<id>`. */
  readonly sessionKey: string;
  readonly toolsets: readonly string[];
  /** Who calls, for the activity log: a thread title or an agent's name. */
  readonly label: string;
  readonly threadId?: string | null;
  readonly agentId?: string | null;
  /** Options per toolset id, checked by that toolset's `parseOptions`. */
  readonly options?: Readonly<Record<string, unknown>>;
  /**
   * How a tool asks the person. Supplied by the caller so the request shows
   * where the person is looking (a request in the thread). Without one, any
   * call that needs the person is refused.
   */
  readonly requestApproval?: ApprovalHandler | null;
  /**
   * Connected apps started by a local command, relayed through the hub: each
   * gets a loopback address behind this grant's token. The hub starts the
   * command on first use and stops it by its PID when the grant ends; its
   * secret environment never leaves the host.
   */
  readonly relays?: readonly RelaySpec[];
  /**
   * Apps the host is the client of (a service the person signed in to): the
   * hub offers each one's tools under its name, asks before acting tools run,
   * and keeps the sign-in to itself.
   */
  readonly remotes?: readonly RemoteApp[];
}

export interface ToolGrant {
  readonly id: string;
  readonly sessionKey: string;
  /** One tool server per toolset, then one per relayed app, ready for `SessionOptions.toolServers`. */
  readonly servers: readonly ToolServerRef[];
  revoke(): void;
}

/** What a tool's handler knows about the call. */
export interface ToolCallContext<O> {
  readonly grant: GrantInfo;
  readonly options: O;
  readonly requestApproval: ApprovalHandler | null;
  /** Aborted when the grant is revoked or the caller goes away. */
  readonly signal: AbortSignal;
}

export interface ToolDefinition<O> {
  /** `[a-z][a-z0-9_]*`, unique within the toolset. */
  readonly name: string;
  readonly description: string;
  readonly inputSchema: ObjectSchema;
  readonly annotations?: {
    readonly readOnlyHint?: boolean;
    readonly destructiveHint?: boolean;
    readonly openWorldHint?: boolean;
  };
  /** Offered only when this returns true for the grant's options. */
  readonly available?: (options: O) => boolean;
  /** The description for the grant's options, when what the tool is for depends on them. */
  readonly describeFor?: (options: O) => string;
  readonly run: (
    input: Readonly<Record<string, unknown>>,
    context: ToolCallContext<O>,
  ) => Promise<ToolResult | string>;
}

export interface ToolsetDefinition<O> {
  /** `[a-z][a-z0-9-]*`: also the tool server's name the coding tool shows. */
  readonly id: string;
  /** Sent to the coding tool when it connects. */
  readonly instructions?: string;
  /** Checks this toolset's options in a grant. Throws when they are invalid. */
  readonly parseOptions: (raw: unknown) => O;
  readonly tools: readonly ToolDefinition<O>[];
  /**
   * The toolset asks nothing itself: these tools (they only look) are let through ahead of
   * time, by name, and every other tool follows the session's access mode
   * (`ToolServerRef.allowAhead`). Absent: the toolset is the app's own and asks the person
   * itself when a call deserves it (`ToolServerRef.own`).
   */
  readonly allowAhead?: readonly string[];
  /** A grant that included this toolset was revoked: drop per-session state. */
  readonly onRevoke?: (grant: GrantInfo) => void;
}

export interface ToolDescriptor {
  readonly toolset: string;
  readonly name: string;
  readonly description: string;
  readonly inputSchema: ObjectSchema;
}
