import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Logger } from '../../node/log';
import {
  appServerName,
  type GrantInfo,
  type ToolActivity,
  type ToolOutcome,
  type ToolsetInfo,
} from '../../shared/tools';
import type { ToolServerRef } from '../sessions/driver';
import type { ActivityLog } from './activity';
import { type RelaySpec, StdioRelay } from './relay';
import { acts, asData, type RemoteApp } from './remote';
import { checkInput, offered } from './schema';
import { HubServer } from './server';
import {
  type ApprovalHandler,
  type GrantRequest,
  type ToolContent,
  type ToolDefinition,
  type ToolDescriptor,
  ToolError,
  type ToolGrant,
  type ToolResult,
  type ToolsetDefinition,
  type ToolsService,
} from './types';

/** Text results are cut here: some coding tools drop longer tool results whole. */
export const TEXT_LIMIT_BYTES = 18_000;
/** An image larger than this (base64 characters) is refused. */
const IMAGE_LIMIT = 2_000_000;
const TOOLSET_ID = /^[a-z][a-z0-9-]{0,31}$/;
const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;
const SESSION_KEY = /^[A-Za-z0-9:._-]{1,128}$/;

/** Protocol versions this server speaks, newest first. */
export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

// biome-ignore lint/suspicious/noExplicitAny: a toolset's options type is erased in the registry
type AnyToolset = ToolsetDefinition<any>;

interface GrantRecord {
  readonly info: { -readonly [K in keyof GrantInfo]: GrantInfo[K] };
  readonly tokenHash: string;
  readonly options: ReadonlyMap<string, unknown>;
  readonly requestApproval: ApprovalHandler | null;
  readonly controller: AbortController;
  /** Relayed command apps, by their path segment (`relay-0`). */
  readonly relays: ReadonlyMap<string, StdioRelay>;
  /** Apps the host is the client of (a service signed in to), by their path segment (`remote-0`). */
  readonly remotes: ReadonlyMap<string, RemoteApp>;
}

/** The path segment of a grant's n-th relayed app. Toolset ids never take this form. */
const relayPath = (index: number): string => `relay-${index}`;
const RELAY_PATH = /^relay-[0-9]+$/;
/** The path segment of a grant's n-th remote app. Toolset ids never take this form either. */
const remotePath = (index: number): string => `remote-${index}`;
const REMOTE_PATH = /^remote-[0-9]+$/;
/** What an approval shows of a call's input. */
const DETAIL_LIMIT = 2000;

export interface HubOptions {
  readonly log: Logger;
  readonly activity: ActivityLog;
  readonly onActivity: (entry: ToolActivity) => void;
  readonly onGrantsChanged: (grants: readonly GrantInfo[]) => void;
  readonly now?: () => number;
}

type JsonRpcId = string | number;
type JsonRpcResponse =
  | { jsonrpc: '2.0'; id: JsonRpcId | null; result: unknown }
  | { jsonrpc: '2.0'; id: JsonRpcId | null; error: { code: number; message: string } };

/**
 * The registry of toolsets and grants, and the protocol logic behind the
 * server. Every call, over the server or in process, goes through `#run`:
 * checked input, bounded output, one activity record.
 */
export class ToolHub implements ToolsService {
  readonly #o: HubOptions;
  readonly #toolsets = new Map<string, AnyToolset>();
  readonly #byToken = new Map<string, GrantRecord>();
  readonly #bySession = new Map<string, GrantRecord>();
  readonly #inflight = new Map<string, AbortController>();
  readonly #closing = new Set<Promise<void>>();
  #server: HubServer | null = null;
  #starting: Promise<HubServer> | null = null;
  #stopped = false;

  constructor(options: HubOptions) {
    this.#o = options;
  }

  register<O>(toolset: ToolsetDefinition<O>): () => void {
    if (
      !TOOLSET_ID.test(toolset.id) ||
      RELAY_PATH.test(toolset.id) ||
      REMOTE_PATH.test(toolset.id)
    ) {
      throw new Error(`Invalid toolset id "${toolset.id}"`);
    }
    if (this.#toolsets.has(toolset.id)) {
      throw new Error(`Toolset "${toolset.id}" is already registered`);
    }
    const names = new Set<string>();
    for (const tool of toolset.tools) {
      if (!TOOL_NAME.test(tool.name) || names.has(tool.name)) {
        throw new Error(`Invalid or repeated tool name "${tool.name}" in "${toolset.id}"`);
      }
      names.add(tool.name);
    }
    this.#toolsets.set(toolset.id, toolset);
    return () => {
      if (this.#toolsets.get(toolset.id) === toolset) this.#toolsets.delete(toolset.id);
    };
  }

  async grant(request: GrantRequest): Promise<ToolGrant> {
    if (this.#stopped) throw new Error('The tool hub is stopped');
    if (!SESSION_KEY.test(request.sessionKey)) throw new Error('Invalid session key');
    const toolsets = [...new Set(request.toolsets)];
    const relaySpecs = request.relays ?? [];
    const remoteApps = request.remotes ?? [];
    if (toolsets.length === 0 && relaySpecs.length === 0 && remoteApps.length === 0) {
      throw new Error('A grant needs at least one toolset or connected app');
    }
    const options = new Map<string, unknown>();
    for (const id of toolsets) {
      const toolset = this.#toolsets.get(id);
      if (toolset === undefined) throw new Error(`No toolset "${id}" is registered`);
      options.set(id, toolset.parseOptions(request.options?.[id] ?? null));
    }
    const server = await this.#ensureServer();
    this.revoke(request.sessionKey);

    const token = randomBytes(32).toString('base64url');
    const record: GrantRecord = {
      info: {
        id: randomUUID(),
        sessionKey: request.sessionKey,
        label: request.label,
        toolsets,
        threadId: request.threadId ?? null,
        agentId: request.agentId ?? null,
        createdAt: this.#now(),
        calls: 0,
      },
      tokenHash: hashToken(token),
      options,
      requestApproval: request.requestApproval ?? null,
      controller: new AbortController(),
      relays: new Map(
        relaySpecs.map((spec, index) => [
          relayPath(index),
          new StdioRelay(spec, this.#o.log.child('relay')),
        ]),
      ),
      remotes: new Map(remoteApps.map((app, index) => [remotePath(index), app])),
    };
    this.#byToken.set(record.tokenHash, record);
    this.#bySession.set(request.sessionKey, record);
    this.#o.log.info('grant', { grant: record.info.id, toolsets, label: request.label });
    this.#grantsChanged();

    const servers: ToolServerRef[] = toolsets.map((id) => {
      const allowAhead = this.#toolsets.get(id)?.allowAhead;
      return {
        name: appServerName(id),
        url: `${server.origin}/mcp/${id}`,
        headers: { Authorization: `Bearer ${token}` },
        // A toolset that asks nothing itself names what may go through ahead of time.
        ...(allowAhead === undefined ? { own: true } : { allowAhead: [...allowAhead] }),
      };
    });
    // A connected app is someone else's server: it follows the access mode.
    relaySpecs.forEach((spec: RelaySpec, index) => {
      servers.push({
        name: spec.name,
        url: `${server.origin}/mcp/${relayPath(index)}`,
        headers: { Authorization: `Bearer ${token}` },
      });
    });
    // An app the host signed in to: the hub asks the person itself before an acting
    // tool runs, so the session lets its calls through (`own`) without preloading them.
    remoteApps.forEach((app, index) => {
      servers.push({
        name: app.name,
        url: `${server.origin}/mcp/${remotePath(index)}`,
        headers: { Authorization: `Bearer ${token}` },
        own: true,
        preload: false,
      });
    });
    return {
      id: record.info.id,
      sessionKey: request.sessionKey,
      servers,
      revoke: () => {
        if (this.#bySession.get(request.sessionKey) === record) this.revoke(request.sessionKey);
      },
    };
  }

  revoke(sessionKey: string): void {
    const record = this.#bySession.get(sessionKey);
    if (record === undefined) return;
    this.#bySession.delete(sessionKey);
    this.#byToken.delete(record.tokenHash);
    record.controller.abort(new ToolError('The session ended'));
    for (const relay of record.relays.values()) {
      const closing = relay.close().catch((error: unknown) => {
        this.#o.log.warn('relay did not stop', { error });
      });
      this.#closing.add(closing);
      void closing.finally(() => this.#closing.delete(closing));
    }
    for (const id of record.info.toolsets) {
      try {
        this.#toolsets.get(id)?.onRevoke?.(record.info);
      } catch (error) {
        this.#o.log.warn('toolset revoke hook failed', { toolset: id, error });
      }
    }
    this.#o.log.info('revoke', { grant: record.info.id });
    this.#grantsChanged();
  }

  grantOf(sessionKey: string): GrantInfo | null {
    const record = this.#bySession.get(sessionKey);
    return record === undefined ? null : { ...record.info };
  }

  tools(sessionKey: string): readonly ToolDescriptor[] {
    const record = this.#bySession.get(sessionKey);
    if (record === undefined) return [];
    return record.info.toolsets.flatMap((id) =>
      this.#available(record, id).map((tool) => ({
        toolset: id,
        name: tool.name,
        description: tool.description,
        inputSchema: offered(tool.inputSchema),
      })),
    );
  }

  async call(
    sessionKey: string,
    toolset: string,
    tool: string,
    input: unknown,
    signal?: AbortSignal,
  ): Promise<ToolResult> {
    const record = this.#bySession.get(sessionKey);
    if (record === undefined) throw new Error('This session has no grant');
    if (!record.info.toolsets.includes(toolset)) {
      throw new Error(`The grant does not include "${toolset}"`);
    }
    const definition = this.#available(record, toolset).find((t) => t.name === tool);
    if (definition === undefined) throw new Error(`Unknown tool "${tool}"`);
    return this.#run(record, toolset, definition, input, signal ?? null);
  }

  toolsets(): readonly ToolsetInfo[] {
    return [...this.#toolsets.values()].map((toolset) => ({
      id: toolset.id,
      tools: toolset.tools.map((tool) => ({ name: tool.name, description: tool.description })),
    }));
  }

  grants(): readonly GrantInfo[] {
    return [...this.#bySession.values()].map((record) => ({ ...record.info }));
  }

  activity(params: {
    readonly sessionKey: string | null;
    readonly limit: number;
    readonly beforeId: number | null;
  }): readonly ToolActivity[] {
    return this.#o.activity.list(params);
  }

  /** The server's origin once started, for tests. */
  get origin(): string | null {
    return this.#server?.origin ?? null;
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    for (const key of [...this.#bySession.keys()]) this.revoke(key);
    const server = this.#server ?? (await this.#starting?.catch(() => null)) ?? null;
    this.#server = null;
    await server?.close();
    // Every relayed app is gone, by its PID, before the hub says it stopped.
    await Promise.all([...this.#closing]);
  }

  // ------------------------------------------------------------- protocol

  /** The grant a request's bearer token maps to, when it may use this toolset. */
  authorize(token: string, toolset: string): GrantRecord | 'unknown' | 'forbidden' {
    const record = this.#byToken.get(hashToken(token));
    if (record === undefined) return 'unknown';
    return record.info.toolsets.includes(toolset) ||
      record.relays.has(toolset) ||
      record.remotes.has(toolset)
      ? record
      : 'forbidden';
  }

  /** Answers one JSON-RPC message; `null` for notifications and responses. */
  async dispatch(
    record: GrantRecord,
    toolset: string,
    message: unknown,
    signal: AbortSignal,
  ): Promise<JsonRpcResponse | null> {
    if (typeof message !== 'object' || message === null || Array.isArray(message)) {
      return rpcError(null, -32600, 'Invalid request');
    }
    const m = message as Record<string, unknown>;
    if (m.jsonrpc !== '2.0') return rpcError(null, -32600, 'Invalid request');
    const relay = record.relays.get(toolset);
    if (relay !== undefined)
      return relay.dispatch(m, AbortSignal.any([signal, record.controller.signal]));
    const remote = record.remotes.get(toolset);
    if (remote !== undefined) {
      return this.#remote(record, remote, m, AbortSignal.any([signal, record.controller.signal]));
    }
    const id = m.id;
    const isRequest = typeof id === 'string' || typeof id === 'number';
    if (typeof m.method !== 'string') {
      // A response to a request of ours (we send none) or garbage: nothing to answer.
      return isRequest || id === undefined ? null : rpcError(null, -32600, 'Invalid request');
    }
    const params = (typeof m.params === 'object' && m.params !== null ? m.params : {}) as Record<
      string,
      unknown
    >;
    if (!isRequest) {
      if (m.method === 'notifications/cancelled') {
        const target = params.requestId;
        if (typeof target === 'string' || typeof target === 'number') {
          this.#inflight
            .get(`${record.info.id}:${String(target)}`)
            ?.abort(new ToolError('Cancelled'));
        }
      }
      return null;
    }
    switch (m.method) {
      case 'initialize': {
        const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
        const definition = this.#toolsets.get(toolset);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: appServerName(toolset), version: '1.0.0' },
            ...(definition?.instructions === undefined
              ? {}
              : { instructions: definition.instructions }),
          },
        };
      }
      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };
      case 'tools/list':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            tools: this.#available(record, toolset).map((tool) => ({
              name: tool.name,
              description: tool.description,
              inputSchema: offered(tool.inputSchema),
              ...(tool.annotations === undefined ? {} : { annotations: tool.annotations }),
            })),
          },
        };
      case 'tools/call': {
        const name = params.name;
        const definition =
          typeof name === 'string'
            ? this.#available(record, toolset).find((tool) => tool.name === name)
            : undefined;
        if (definition === undefined) {
          return rpcError(id, -32602, `Unknown tool: ${String(name)}`);
        }
        const key = `${record.info.id}:${String(id)}`;
        const controller = new AbortController();
        const forward = (): void => controller.abort(signal.reason);
        signal.addEventListener('abort', forward, { once: true });
        this.#inflight.set(key, controller);
        try {
          const result = await this.#run(
            record,
            toolset,
            definition,
            params.arguments ?? {},
            controller.signal,
          );
          return {
            jsonrpc: '2.0',
            id,
            result: { content: result.content, isError: result.isError === true },
          };
        } finally {
          signal.removeEventListener('abort', forward);
          if (this.#inflight.get(key) === controller) this.#inflight.delete(key);
        }
      }
      default:
        return rpcError(id, -32601, `Method not found: ${m.method}`);
    }
  }

  // ------------------------------------------------------------- internals

  /** One JSON-RPC message for a remote app: its tools listed by it, its calls run by `#runRemote`. */
  async #remote(
    record: GrantRecord,
    app: RemoteApp,
    m: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<JsonRpcResponse | null> {
    const id = m.id;
    if (typeof m.method !== 'string' || (typeof id !== 'string' && typeof id !== 'number')) {
      return null;
    }
    const params = (typeof m.params === 'object' && m.params !== null ? m.params : {}) as Record<
      string,
      unknown
    >;
    switch (m.method) {
      case 'initialize': {
        const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: app.name, version: '1.0.0' },
          },
        };
      }
      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };
      case 'tools/list':
        try {
          const tools = await app.tools(signal);
          return {
            jsonrpc: '2.0',
            id,
            result: {
              tools: tools.map((tool) => ({
                name: tool.name,
                description: tool.description,
                inputSchema: tool.inputSchema,
                ...(tool.annotations === undefined ? {} : { annotations: tool.annotations }),
              })),
            },
          };
        } catch (error) {
          return rpcError(id, -32603, error instanceof Error ? error.message : 'The app failed');
        }
      case 'tools/call': {
        if (typeof params.name !== 'string') return rpcError(id, -32602, 'Unknown tool');
        const result = await this.#runRemote(
          record,
          app,
          params.name,
          params.arguments ?? {},
          signal,
        );
        return {
          jsonrpc: '2.0',
          id,
          result: { content: result.content, isError: result.isError === true },
        };
      }
      default:
        return rpcError(id, -32601, `Method not found: ${m.method}`);
    }
  }

  /**
   * A call to a remote app: an acting tool asks the person first (unless the
   * app says it may act now), the result is framed as data and bounded, and
   * the call is one activity record like any other.
   */
  async #runRemote(
    record: GrantRecord,
    app: RemoteApp,
    name: string,
    input: unknown,
    signal: AbortSignal,
  ): Promise<ToolResult> {
    const started = this.#now();
    record.info.calls++;
    let result: ToolResult;
    let outcome: ToolOutcome;
    let error: string | null = null;
    try {
      const tool = (await app.tools(signal)).find((entry) => entry.name === name);
      if (tool === undefined) throw new ToolError(`${app.label} has no tool ${name}`);
      if (acts(tool) && (await app.actsFreely?.()) !== true) {
        const ask = record.requestApproval;
        const detail = JSON.stringify(input ?? {}, null, 2) ?? '';
        const decision =
          ask === null
            ? 'deny'
            : await ask(
                {
                  title: app.approvalTitle?.(tool.name) ?? `${app.label}: ${tool.name}`,
                  detail:
                    detail.length > DETAIL_LIMIT ? `${detail.slice(0, DETAIL_LIMIT)}…` : detail,
                  input: input ?? {},
                  origin: null,
                },
                signal,
              );
        if (decision === 'deny') {
          throw new ToolError(`The person did not allow ${tool.name} of ${app.label} this time.`, {
            denied: true,
          });
        }
      }
      const raw = await app.call(tool.name, input, signal);
      result = { ...bound(asData(app.label, raw)), target: app.label };
      outcome = result.isError === true ? 'error' : 'ok';
      if (raw.isError) error = firstText({ content: raw.content })?.slice(0, 300) ?? null;
    } catch (thrown) {
      const aborted = signal.aborted;
      const denied = thrown instanceof ToolError && thrown.denied;
      const told =
        aborted || denied || !(thrown instanceof Error) ? null : (app.failed?.(thrown) ?? null);
      const message = aborted
        ? reasonText(signal.reason)
        : (told ?? (thrown instanceof Error ? thrown.message : 'The app failed unexpectedly'));
      result = {
        content: [{ type: 'text', text: message }],
        isError: true,
        target: app.label,
        denied,
      };
      outcome = aborted ? 'cancelled' : denied ? 'denied' : 'error';
      error = message;
    }
    const entry = this.#o.activity.add({
      at: started,
      sessionKey: record.info.sessionKey,
      label: record.info.label,
      toolset: app.name,
      tool: name.slice(0, 64),
      target: app.label,
      outcome,
      durationMs: this.#now() - started,
      error,
    });
    this.#o.onActivity(entry);
    return result;
  }

  #available(record: GrantRecord, toolset: string): readonly ToolDefinition<unknown>[] {
    const definition = this.#toolsets.get(toolset);
    if (definition === undefined) return [];
    const options = record.options.get(toolset);
    return definition.tools
      .filter((tool) => tool.available?.(options) ?? true)
      .map((tool) =>
        tool.describeFor === undefined ? tool : { ...tool, description: tool.describeFor(options) },
      );
  }

  async #run(
    record: GrantRecord,
    toolset: string,
    tool: ToolDefinition<unknown>,
    input: unknown,
    callerSignal: AbortSignal | null,
  ): Promise<ToolResult> {
    const started = this.#now();
    record.info.calls++;
    const signal =
      callerSignal === null
        ? record.controller.signal
        : AbortSignal.any([record.controller.signal, callerSignal]);
    let result: ToolResult;
    let outcome: ToolOutcome;
    let error: string | null = null;
    const problem = checkInput(tool.inputSchema, input);
    if (problem !== null) {
      result = { content: [{ type: 'text', text: problem }], isError: true };
      outcome = 'error';
      error = problem;
    } else {
      try {
        const raw = await tool.run(input as Record<string, unknown>, {
          grant: { ...record.info },
          options: record.options.get(toolset),
          requestApproval: record.requestApproval,
          signal,
        });
        result = bound(typeof raw === 'string' ? { content: [{ type: 'text', text: raw }] } : raw);
        outcome = result.denied ? 'denied' : result.isError ? 'error' : 'ok';
        if (result.isError) error = firstText(result);
      } catch (thrown) {
        const aborted = signal.aborted;
        const message = aborted
          ? reasonText(signal.reason)
          : thrown instanceof ToolError
            ? thrown.message
            : 'The tool failed unexpectedly';
        if (!aborted && !(thrown instanceof ToolError)) {
          this.#o.log.error('tool failed', { toolset, tool: tool.name, error: thrown });
        }
        result = {
          content: [{ type: 'text', text: message }],
          isError: true,
          target: thrown instanceof ToolError ? thrown.target : null,
          denied: thrown instanceof ToolError && thrown.denied,
        };
        outcome = aborted ? 'cancelled' : result.denied ? 'denied' : 'error';
        error = message;
      }
    }
    const entry = this.#o.activity.add({
      at: started,
      sessionKey: record.info.sessionKey,
      label: record.info.label,
      toolset,
      tool: tool.name,
      target: result.target ?? null,
      outcome,
      durationMs: this.#now() - started,
      error,
    });
    this.#o.onActivity(entry);
    return result;
  }

  async #ensureServer(): Promise<HubServer> {
    if (this.#server !== null) return this.#server;
    this.#starting ??= HubServer.start({ hub: this, log: this.#o.log.child('server') }).then(
      (server) => {
        this.#server = server;
        return server;
      },
      (error: unknown) => {
        this.#starting = null;
        throw error;
      },
    );
    return this.#starting;
  }

  #grantsChanged(): void {
    this.#o.onGrantsChanged(this.grants());
  }

  #now(): number {
    return this.#o.now?.() ?? Date.now();
  }
}

export type { GrantRecord };

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('base64url');
}

function rpcError(id: unknown, code: number, message: string): JsonRpcResponse {
  const safeId = typeof id === 'string' || typeof id === 'number' ? id : null;
  return { jsonrpc: '2.0', id: safeId, error: { code, message } };
}

function firstText(result: ToolResult): string | null {
  const text = result.content.find((part) => part.type === 'text');
  return text?.type === 'text' ? text.text : null;
}

function reasonText(reason: unknown): string {
  return reason instanceof Error ? reason.message : 'Cancelled';
}

/** Keeps a result under the byte budget: text is cut with a note, oversized images dropped. */
export function bound(result: ToolResult, limit = TEXT_LIMIT_BYTES): ToolResult {
  let budget = limit;
  let cut = false;
  const content: ToolContent[] = [];
  for (const part of result.content) {
    if (part.type === 'image') {
      if (part.data.length <= IMAGE_LIMIT) content.push(part);
      else content.push({ type: 'text', text: '[The image was too large to return.]' });
      continue;
    }
    const bytes = Buffer.byteLength(part.text, 'utf8');
    if (bytes <= budget) {
      content.push(part);
      budget -= bytes;
      continue;
    }
    cut = true;
    if (budget > 0) content.push({ type: 'text', text: cutUtf8(part.text, budget) });
    budget = 0;
  }
  if (cut) {
    content.push({
      type: 'text',
      text: `\n[Cut at ${limit} bytes. Ask for less: a smaller scope, a filter, or the next page.]`,
    });
  }
  return { ...result, content };
}

function cutUtf8(text: string, bytes: number): string {
  const buffer = Buffer.from(text, 'utf8').subarray(0, bytes);
  // Drop a partial character at the end.
  return buffer.toString('utf8').replace(/�$/, '');
}
