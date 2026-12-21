/**
 * The tool hub: one local server through which every coding tool the app
 * drives can call tools the app provides (the browser, and later memory,
 * routines, pull requests…). Domains register toolsets in the host; a caller
 * (the sessions engine, the agents domain) asks for a grant per session and
 * hands the resulting tool servers to the driver.
 *
 * This file holds what the interface can read: the activity log and the
 * grants that are live. Payloads are plain JSON; times are epoch ms.
 */

/**
 * The name a coding tool shows for one of the app's toolsets: `complot-memory`.
 * The prefix keeps the app's servers apart from a person's own servers of the
 * same name (`memory`, `browser`…) in the tool's own configuration. This is
 * the one place the name is made.
 */
export function appServerName(toolset: string): string {
  return `complot-${toolset}`;
}

/**
 * Whether a server is one of the app's that works on web pages: an agent's browser
 * (`browser`) or a Code thread's side panel (`panel`). Their calls are the browser's steps.
 */
export function isPageServer(server: string): boolean {
  return server === appServerName('browser') || server === appServerName('panel');
}

/**
 * How a connected app's tool server name begins (`app-fastmail`): it keeps a
 * person's apps apart from the app's own toolsets. A step row names the app
 * without it ("Fastmail: send mail").
 */
export const CONNECTED_APP_PREFIX = 'app-';

/** How one tool call ended. `denied`: the policy or the person refused it. */
export type ToolOutcome = 'ok' | 'error' | 'denied' | 'cancelled';

/** One recorded tool call. Never holds page text, typed text or secrets. */
export interface ToolActivity {
  readonly id: number;
  readonly at: number;
  /** The session that called: `thread:<id>`, `agent:<id>`… */
  readonly sessionKey: string;
  /** Who called, for people: a thread title or an agent's name. */
  readonly label: string;
  readonly toolset: string;
  readonly tool: string;
  /** One short line naming what the call acted on: a site, an element, a tab. */
  readonly target: string | null;
  readonly outcome: ToolOutcome;
  readonly durationMs: number;
  /** Why it failed or was refused; `null` when it worked. */
  readonly error: string | null;
}

export interface ToolInfo {
  readonly name: string;
  readonly description: string;
}

export interface ToolsetInfo {
  readonly id: string;
  readonly tools: readonly ToolInfo[];
}

/** A live grant, without its token. */
export interface GrantInfo {
  readonly id: string;
  readonly sessionKey: string;
  readonly label: string;
  readonly toolsets: readonly string[];
  readonly threadId: string | null;
  readonly agentId: string | null;
  readonly createdAt: number;
  /** Calls made with this grant so far. */
  readonly calls: number;
}

export interface ToolsDomain {
  methods: {
    /** Recorded calls, newest first. `beforeId` pages back. */
    activity: {
      params: {
        readonly sessionKey: string | null;
        readonly limit: number;
        readonly beforeId: number | null;
      };
      result: readonly ToolActivity[];
    };
    toolsets: { params: undefined; result: readonly ToolsetInfo[] };
    grants: { params: undefined; result: readonly GrantInfo[] };
  };
  events: {
    /** A call ended. */
    activity: ToolActivity;
    grantsChanged: readonly GrantInfo[];
  };
}
