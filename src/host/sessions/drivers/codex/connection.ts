/**
 * One live connection to the tool's `app-server`: the process, the JSON-RPC
 * peer and the handshake, plus the reads every connection needs (the model
 * list and the configured defaults).
 */

import type { ToolDefaults } from './controls.ts';
import type { Executable } from './executable.ts';
import { RpcConnection, RpcFailure, type RpcHandlers, type RpcLog } from './jsonrpc.ts';
import { type ServerProcess, startServer } from './process.ts';
import type { Model } from './protocol.ts';

export interface ConnectionLog extends RpcLog {
  info(message: string, fields?: Record<string, unknown>): void;
}

/** Notifications no part of the driver reads; the tool is asked not to send them. */
export const IGNORED_NOTIFICATIONS = [
  'turn/diff/updated',
  'item/commandExecution/terminalInteraction',
  'item/reasoning/textDelta',
  'hook/started',
  'hook/completed',
  'remoteControl/status/changed',
  'app/list/updated',
  'skills/changed',
  'fs/changed',
  'thread/started',
  'thread/status/changed',
  'thread/readState/changed',
  'thread/settings/updated',
  'account/updated',
  'turn/moderationMetadata',
  'model/verification',
  'model/safetyBuffering/updated',
] as const;

export interface ClientIdentity {
  readonly name: string;
  readonly title: string;
  readonly version: string;
}

/** Every wire line, with the number of the connection it belongs to (1 for the first started). */
export type WireTap = (direction: 'in' | 'out', line: string, connection: number) => void;

/** Starts the tool's server process. Tests replace it with a recorded conversation. */
export type ServerStarter = (options: {
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
}) => ServerProcess;

export function processStarter(
  executable: Executable,
  log: RpcLog,
  onWire?: WireTap,
): ServerStarter {
  let started = 0;
  return ({ cwd, env }) => {
    const connection = ++started;
    return startServer(executable, {
      args: ['app-server'],
      cwd,
      env,
      log,
      ...(onWire ? { onWire: (direction, line) => onWire(direction, line, connection) } : {}),
    });
  };
}

/** True when the tool rejected the call because it does not know the method at all. */
export function isMissingMethod(error: unknown, method: string): boolean {
  if (!(error instanceof RpcFailure)) return false;
  return (
    error.code === -32601 ||
    (error.message.includes('unknown variant') && error.message.includes(`\`${method}\``))
  );
}

export class Connection {
  readonly rpc: RpcConnection;
  readonly server: ServerProcess;

  private constructor(server: ServerProcess, rpc: RpcConnection) {
    this.server = server;
    this.rpc = rpc;
  }

  /** Starts the process and completes the handshake. Stops the process if the handshake fails. */
  static async open(
    starter: ServerStarter,
    options: {
      readonly cwd: string;
      readonly env: Readonly<Record<string, string>>;
      readonly client: ClientIdentity;
      readonly handlers: RpcHandlers;
      readonly log: RpcLog;
    },
  ): Promise<Connection> {
    const server = starter({ cwd: options.cwd, env: options.env });
    const rpc = new RpcConnection(server.transport, options.handlers, options.log);
    const connection = new Connection(server, rpc);
    try {
      await rpc.request(
        'initialize',
        {
          clientInfo: options.client,
          capabilities: {
            experimentalApi: false,
            requestAttestation: false,
            optOutNotificationMethods: [...IGNORED_NOTIFICATIONS],
          },
        },
        30_000,
      );
      rpc.notify('initialized');
    } catch (error) {
      await server.stop();
      const tail = server.stderrTail();
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(tail ? `${message}\n${tail}` : message);
    }
    return connection;
  }

  /** Every model the tool lists, hidden ones included, across pages. */
  async models(): Promise<Model[]> {
    const models: Model[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 20; page++) {
      const reply: { data?: unknown; nextCursor?: unknown } = await this.rpc.request('model/list', {
        includeHidden: true,
        cursor,
      });
      if (Array.isArray(reply.data)) {
        for (const entry of reply.data) {
          if (isModel(entry)) models.push(entry);
        }
      }
      cursor = typeof reply.nextCursor === 'string' ? reply.nextCursor : null;
      if (!cursor) break;
    }
    return models;
  }

  /**
   * The model and reasoning effort the tool's configuration selects, as seen
   * from `cwd`. Only these two fields are read; the rest of the configuration
   * is never kept or logged.
   */
  async defaults(cwd: string | null): Promise<ToolDefaults> {
    try {
      const reply: { config?: { model?: unknown; model_reasoning_effort?: unknown } } =
        await this.rpc.request('config/read', { includeLayers: false, cwd });
      const config = reply.config ?? {};
      return {
        model: typeof config.model === 'string' ? config.model : null,
        effort:
          typeof config.model_reasoning_effort === 'string' ? config.model_reasoning_effort : null,
      };
    } catch {
      return { model: null, effort: null };
    }
  }

  async close(): Promise<void> {
    await this.server.stop();
  }
}

function isModel(value: unknown): value is Model {
  if (typeof value !== 'object' || value === null) return false;
  const model = value as Record<string, unknown>;
  return (
    typeof model.model === 'string' &&
    typeof model.displayName === 'string' &&
    typeof model.hidden === 'boolean' &&
    Array.isArray(model.supportedReasoningEfforts)
  );
}
