/**
 * The part of the Agent Client Protocol (version 1) this client speaks,
 * written from the protocol's published schema. Every field an agent may
 * leave out is optional here, and agents add their own fields under `_meta`.
 */

export const PROTOCOL_VERSION = 1;

export const METHODS = {
  initialize: 'initialize',
  sessionNew: 'session/new',
  sessionLoad: 'session/load',
  sessionResume: 'session/resume',
  sessionFork: 'session/fork',
  sessionPrompt: 'session/prompt',
  sessionCancel: 'session/cancel',
  sessionClose: 'session/close',
  sessionSetMode: 'session/set_mode',
  sessionSetConfigOption: 'session/set_config_option',
  sessionUpdate: 'session/update',
  requestPermission: 'session/request_permission',
} as const;

export type Meta = Record<string, unknown>;

export interface Implementation {
  readonly name: string;
  readonly title?: string | null;
  readonly version: string;
}

export interface InitializeParams {
  readonly protocolVersion: number;
  readonly clientCapabilities: {
    readonly fs: { readonly readTextFile: boolean; readonly writeTextFile: boolean };
    readonly terminal: boolean;
  };
  readonly clientInfo?: Implementation;
}

export interface AgentCapabilities {
  readonly loadSession?: boolean;
  readonly promptCapabilities?: {
    readonly image?: boolean;
    readonly audio?: boolean;
    readonly embeddedContext?: boolean;
  };
  readonly mcpCapabilities?: { readonly http?: boolean; readonly sse?: boolean };
  readonly sessionCapabilities?: {
    readonly list?: object | null;
    readonly resume?: object | null;
    readonly fork?: object | null;
    readonly close?: object | null;
  };
  readonly _meta?: Meta;
}

export interface AuthMethod {
  readonly id: string;
  readonly name: string;
  readonly description?: string | null;
}

export interface InitializeResult {
  readonly protocolVersion: number;
  readonly agentCapabilities?: AgentCapabilities;
  readonly authMethods?: readonly AuthMethod[];
  readonly agentInfo?: Implementation | null;
  readonly _meta?: Meta;
}

export interface HttpMcpServer {
  readonly type: 'http';
  readonly name: string;
  readonly url: string;
  readonly headers: readonly { readonly name: string; readonly value: string }[];
}

export interface SessionModeState {
  readonly currentModeId: string;
  readonly availableModes: readonly {
    readonly id: string;
    readonly name: string;
    readonly description?: string | null;
  }[];
}

export interface ConfigSelectOption {
  readonly value: string;
  readonly name: string;
  readonly description?: string | null;
}

export interface ConfigSelectGroup {
  readonly group: string;
  readonly name: string;
  readonly options: readonly ConfigSelectOption[];
}

export interface ConfigOption {
  readonly id: string;
  readonly name: string;
  readonly description?: string | null;
  /** `mode`, `model`, `thought_level`, or an agent's own category. */
  readonly category?: string | null;
  readonly type: string;
  readonly currentValue: unknown;
  readonly options?: readonly (ConfigSelectOption | ConfigSelectGroup)[];
}

/** What `session/new`, `session/load`, `session/resume` and `session/fork` return. */
export interface SessionSetup {
  readonly sessionId?: string;
  readonly modes?: SessionModeState | null;
  readonly configOptions?: readonly ConfigOption[] | null;
  /** The protocol's draft model state; agents that send it fill in their own `_meta`. */
  readonly models?: unknown;
  readonly _meta?: Meta;
}

export type ContentBlock =
  | { readonly type: 'text'; readonly text: string }
  | {
      readonly type: 'image';
      readonly mimeType: string;
      readonly data: string;
      readonly uri?: string;
    }
  | {
      readonly type: 'resource_link';
      readonly uri: string;
      readonly name: string;
      readonly mimeType?: string;
    }
  | {
      readonly type: 'resource';
      readonly resource: {
        readonly uri: string;
        readonly text?: string;
        readonly mimeType?: string;
      };
    }
  | { readonly type: string; readonly [key: string]: unknown };

export type StopReason = 'end_turn' | 'max_tokens' | 'max_turn_requests' | 'refusal' | 'cancelled';

export interface PromptResult {
  readonly stopReason: StopReason | string;
  readonly usage?: {
    readonly inputTokens?: number;
    readonly outputTokens?: number;
    readonly totalTokens?: number;
  } | null;
  readonly _meta?: Meta;
}

export type ToolKind =
  | 'read'
  | 'edit'
  | 'delete'
  | 'move'
  | 'search'
  | 'execute'
  | 'think'
  | 'fetch'
  | 'switch_mode'
  | 'other';

export type ToolCallStatus = 'pending' | 'in_progress' | 'completed' | 'failed';

export type ToolCallContent =
  | { readonly type: 'content'; readonly content: ContentBlock }
  | {
      readonly type: 'diff';
      readonly path: string;
      readonly oldText?: string | null;
      readonly newText: string;
    }
  | { readonly type: 'terminal'; readonly terminalId: string };

export interface ToolCallFields {
  readonly toolCallId: string;
  readonly title?: string | null;
  readonly kind?: ToolKind | string | null;
  readonly status?: ToolCallStatus | string | null;
  readonly content?: readonly ToolCallContent[] | null;
  readonly locations?: readonly { readonly path: string; readonly line?: number | null }[] | null;
  readonly rawInput?: unknown;
  readonly rawOutput?: unknown;
  readonly _meta?: Meta;
}

export interface PlanEntry {
  readonly content: string;
  readonly priority?: string;
  readonly status: 'pending' | 'in_progress' | 'completed' | string;
}

export type SessionUpdate =
  | { readonly sessionUpdate: 'user_message_chunk'; readonly content: ContentBlock }
  | {
      readonly sessionUpdate: 'agent_message_chunk';
      readonly content: ContentBlock;
      readonly messageId?: string | null;
    }
  | {
      readonly sessionUpdate: 'agent_thought_chunk';
      readonly content: ContentBlock;
      readonly messageId?: string | null;
    }
  | ({ readonly sessionUpdate: 'tool_call' } & ToolCallFields)
  | ({ readonly sessionUpdate: 'tool_call_update' } & ToolCallFields)
  | { readonly sessionUpdate: 'plan'; readonly entries: readonly PlanEntry[] }
  | { readonly sessionUpdate: 'available_commands_update'; readonly availableCommands: unknown }
  | { readonly sessionUpdate: 'current_mode_update'; readonly currentModeId: string }
  | {
      readonly sessionUpdate: 'config_option_update';
      readonly configOptions: readonly ConfigOption[];
    }
  | { readonly sessionUpdate: 'session_info_update'; readonly title?: string | null }
  | {
      readonly sessionUpdate: 'usage_update';
      readonly used: number;
      readonly size: number;
      readonly cost?: { readonly amount: number; readonly currency: string } | null;
    }
  | { readonly sessionUpdate: string; readonly [key: string]: unknown };

export interface SessionNotification {
  readonly sessionId: string;
  readonly update: SessionUpdate;
}

export type PermissionOptionKind = 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always';

export interface PermissionOption {
  readonly optionId: string;
  readonly name: string;
  readonly kind: PermissionOptionKind | string;
}

export interface RequestPermissionParams {
  readonly sessionId: string;
  readonly toolCall: ToolCallFields;
  readonly options: readonly PermissionOption[];
}

export type RequestPermissionOutcome =
  | { readonly outcome: 'cancelled' }
  | { readonly outcome: 'selected'; readonly optionId: string };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}
