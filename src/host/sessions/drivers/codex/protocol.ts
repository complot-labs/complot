/**
 * The subset of the tool's `app-server` wire protocol this driver speaks.
 *
 * Written by hand from the bindings the installed tool generates for itself
 * (its `generate-ts` command, kept out of the repository). Only the
 * fields the driver reads or sends are declared; everything else on the wire
 * is ignored. Every shape here is untrusted input until a reader checks it.
 */

export type RequestId = string | number;

export interface WireRequest {
  readonly id: RequestId;
  readonly method: string;
  readonly params?: unknown;
}

export interface WireNotification {
  readonly method: string;
  readonly params?: unknown;
}

export interface WireResponse {
  readonly id: RequestId;
  readonly result?: unknown;
  readonly error?: WireError;
}

export interface WireError {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

// ------------------------------------------------------------ vocabulary

/** The tool's approval policies (the object-shaped granular policy is not offered). */
export const APPROVAL_POLICIES = ['untrusted', 'on-request', 'never'] as const;
export type ApprovalPolicy = (typeof APPROVAL_POLICIES)[number];

export const SANDBOX_MODES = ['read-only', 'workspace-write', 'danger-full-access'] as const;
export type SandboxMode = (typeof SANDBOX_MODES)[number];

export type SandboxPolicy =
  | { readonly type: 'dangerFullAccess' }
  | { readonly type: 'readOnly'; readonly networkAccess: boolean }
  | {
      readonly type: 'workspaceWrite';
      readonly writableRoots: readonly string[];
      readonly networkAccess: boolean;
      readonly excludeTmpdirEnvVar: boolean;
      readonly excludeSlashTmp: boolean;
    };

export type UserInput =
  | { readonly type: 'text'; readonly text: string; readonly text_elements: readonly never[] }
  | { readonly type: 'localImage'; readonly path: string };

// ---------------------------------------------------------------- client

export interface InitializeParams {
  readonly clientInfo: { readonly name: string; readonly title: string; readonly version: string };
  readonly capabilities: {
    readonly experimentalApi: boolean;
    readonly requestAttestation: boolean;
    readonly optOutNotificationMethods?: readonly string[];
  };
}

export interface ThreadStartParams {
  readonly cwd: string;
  readonly model: string | null;
  readonly approvalPolicy: ApprovalPolicy;
  readonly sandbox: SandboxMode;
  readonly config: Readonly<Record<string, unknown>> | null;
  readonly developerInstructions: string | null;
  readonly ephemeral?: boolean;
}

export interface ThreadResumeParams extends Omit<ThreadStartParams, 'ephemeral'> {
  readonly threadId: string;
  readonly excludeTurns: boolean;
}

export interface TurnStartParams {
  readonly threadId: string;
  readonly input: readonly UserInput[];
  readonly model: string | null;
  readonly effort: string | null;
  readonly approvalPolicy: ApprovalPolicy;
  readonly sandboxPolicy: SandboxPolicy;
}

export interface TurnSteerParams {
  readonly threadId: string;
  readonly input: readonly UserInput[];
  readonly expectedTurnId: string;
}

// ----------------------------------------------------------- server data

export interface Model {
  readonly id: string;
  readonly model: string;
  readonly displayName: string;
  readonly description: string;
  readonly hidden: boolean;
  readonly isDefault: boolean;
  readonly defaultReasoningEffort: string;
  readonly supportedReasoningEfforts: readonly {
    readonly reasoningEffort: string;
    readonly description: string;
  }[];
  readonly inputModalities: readonly string[];
}

export type Account =
  | { readonly type: 'apiKey' }
  | {
      readonly type: 'chatgpt';
      readonly email: string | null;
      readonly planType: string;
      readonly workspaceName: string | null;
    }
  | { readonly type: string };

export interface RateLimitWindow {
  readonly usedPercent: number;
  readonly windowDurationMins: number | null;
  /** Unix seconds. */
  readonly resetsAt: number | null;
}

export interface RateLimitSnapshot {
  readonly limitId: string | null;
  readonly limitName: string | null;
  readonly primary: RateLimitWindow | null;
  readonly secondary: RateLimitWindow | null;
  readonly planType: string | null;
  readonly rateLimitReachedType: string | null;
  readonly spendControlReached?: boolean | null;
}

export interface RateLimitsRead {
  readonly ordinaryUsageAllowed?: boolean | null;
  readonly rateLimits: RateLimitSnapshot;
  readonly rateLimitsByLimitId: Readonly<Record<string, RateLimitSnapshot | undefined>> | null;
}

export interface TurnError {
  readonly message: string;
  readonly codexErrorInfo: unknown;
  readonly additionalDetails: string | null;
}

export interface Turn {
  readonly id: string;
  readonly status: 'completed' | 'interrupted' | 'failed' | 'inProgress';
  readonly error: TurnError | null;
  readonly durationMs?: number | null;
}

export interface FileUpdateChange {
  readonly path: string;
  readonly kind: { readonly type: 'add' | 'delete' | 'update'; readonly move_path?: string | null };
  readonly diff: string;
}

export type CommandAction =
  | {
      readonly type: 'read';
      readonly command: string;
      readonly name: string;
      readonly path: string;
    }
  | { readonly type: 'listFiles'; readonly command: string; readonly path: string | null }
  | {
      readonly type: 'search';
      readonly command: string;
      readonly query: string | null;
      readonly path: string | null;
    }
  | { readonly type: 'unknown'; readonly command: string };

/** Thread items, flat on the wire, keyed by `type`. Unknown types pass through as `other`. */
export type ThreadItem =
  | { readonly type: 'userMessage'; readonly id: string }
  | { readonly type: 'agentMessage'; readonly id: string; readonly text: string }
  | {
      readonly type: 'reasoning';
      readonly id: string;
      readonly summary: readonly string[];
      readonly content: readonly string[];
    }
  | { readonly type: 'plan'; readonly id: string; readonly text: string }
  | {
      readonly type: 'commandExecution';
      readonly id: string;
      readonly command: string;
      readonly cwd: string;
      readonly status: 'inProgress' | 'completed' | 'failed' | 'declined';
      readonly commandActions: readonly CommandAction[];
      readonly aggregatedOutput: string | null;
      readonly exitCode: number | null;
    }
  | {
      readonly type: 'fileChange';
      readonly id: string;
      readonly changes: readonly FileUpdateChange[];
      readonly status: 'inProgress' | 'completed' | 'failed' | 'declined';
    }
  | {
      readonly type: 'mcpToolCall';
      readonly id: string;
      readonly server: string;
      readonly tool: string;
      readonly status: 'inProgress' | 'completed' | 'failed';
      readonly arguments: unknown;
      readonly result: { readonly content: readonly unknown[] } | null;
      readonly error: { readonly message: string } | null;
    }
  | {
      readonly type: 'dynamicToolCall';
      readonly id: string;
      readonly tool: string;
      readonly status: 'inProgress' | 'completed' | 'failed';
      readonly arguments: unknown;
    }
  | {
      readonly type: 'collabAgentToolCall';
      readonly id: string;
      /** `spawnAgent` starts a sub-agent; the others wait for, write to or close one. */
      readonly tool: string;
      readonly status: 'inProgress' | 'completed' | 'failed' | 'interrupted';
      readonly prompt: string | null;
      /** The threads of the sub-agents the call is about. */
      readonly receiverThreadIds?: readonly string[];
      /** Each sub-agent's state, by its thread, as of this call. */
      readonly agentsStates?: Readonly<
        Record<string, { readonly status: string; readonly message: string | null } | undefined>
      >;
    }
  | {
      readonly type: 'webSearch';
      readonly id: string;
      readonly query: string;
      readonly action: {
        readonly type: string;
        readonly query?: string | null;
        readonly url?: string | null;
      } | null;
    }
  | { readonly type: 'imageView'; readonly id: string; readonly path: string }
  | { readonly type: 'contextCompaction'; readonly id: string }
  /** The tool waits between two checks of long-running work, spending nothing (0.179.0). */
  | { readonly type: 'sleep'; readonly id: string; readonly durationMs: number }
  | { readonly type: 'other'; readonly id: string; readonly wireType: string };

// -------------------------------------------------------- server requests

export interface CommandApprovalParams {
  readonly threadId: string;
  readonly turnId: string;
  readonly itemId: string;
  readonly kind?: string;
  readonly reason?: string | null;
  readonly command?: string | null;
  readonly cwd?: string | null;
  /** What the tool parsed the command into (present in the versions recorded). */
  readonly commandActions?: readonly CommandAction[] | null;
  readonly proposedExecpolicyAmendment?: readonly string[] | null;
  readonly proposedNetworkPolicyAmendments?: readonly NetworkPolicyAmendment[] | null;
  readonly networkApprovalContext?: { readonly host: string; readonly protocol: string } | null;
  /** Ordered list of the decisions this prompt accepts (absent in older versions). */
  readonly availableDecisions?: readonly CommandApprovalDecision[] | null;
}

export type NetworkPolicyAmendment = { readonly host: string; readonly action: 'allow' | 'deny' };

export type CommandApprovalDecision =
  | 'accept'
  | 'acceptForSession'
  | { readonly acceptWithExecpolicyAmendment: { readonly execpolicy_amendment: readonly string[] } }
  | {
      readonly applyNetworkPolicyAmendment: {
        readonly network_policy_amendment: NetworkPolicyAmendment;
      };
    }
  | 'decline'
  | 'cancel';

export interface FileChangeApprovalParams {
  readonly threadId: string;
  readonly turnId: string;
  readonly itemId: string;
  readonly reason?: string | null;
  readonly grantRoot?: string | null;
}

export interface PermissionsApprovalParams {
  readonly threadId: string;
  readonly turnId: string;
  readonly itemId: string;
  readonly cwd: string;
  readonly reason: string | null;
  readonly permissions: {
    readonly network: { readonly enabled: boolean | null } | null;
    readonly fileSystem: {
      readonly read: readonly string[] | null;
      readonly write: readonly string[] | null;
    } | null;
  };
}

export interface UserInputParams {
  readonly threadId: string;
  readonly turnId: string;
  readonly itemId: string;
  readonly questions: readonly {
    readonly id: string;
    readonly header: string;
    readonly question: string;
    readonly isOther: boolean;
    readonly isSecret: boolean;
    readonly options: readonly { readonly label: string; readonly description: string }[] | null;
  }[];
}

export type ElicitationParams = {
  readonly threadId: string;
  readonly turnId: string | null;
  readonly serverName: string;
} & (
  | {
      readonly mode: 'form';
      readonly message: string;
      readonly requestedSchema: {
        readonly properties: Readonly<Record<string, ElicitationField | undefined>>;
        readonly required?: readonly string[];
      };
    }
  | {
      readonly mode: 'url';
      readonly message: string;
      readonly url: string;
      readonly elicitationId: string;
    }
);

export interface ElicitationField {
  readonly type: 'string' | 'number' | 'integer' | 'boolean' | 'array';
  readonly title?: string;
  readonly description?: string;
  readonly enum?: readonly string[];
  readonly enumNames?: readonly string[];
  readonly oneOf?: readonly { readonly const: string; readonly title: string }[];
  readonly items?: {
    readonly enum?: readonly string[];
    readonly anyOf?: readonly { readonly const: string; readonly title: string }[];
  };
}
