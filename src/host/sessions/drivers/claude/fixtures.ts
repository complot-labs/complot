import type { Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { QueryFactory, QueryLike } from './session';

/**
 * Recorded conversations with the installed tool, for tests that must not
 * spend anyone's quota. A recording keeps the stream and the permission
 * questions in order; replay plays them back to the driver and waits where
 * the person (or an interrupt) acted.
 *
 * Only tests and `scripts/drive.ts` use this file.
 */

export type FixtureStep =
  | { readonly kind: 'message'; readonly message: unknown }
  | {
      readonly kind: 'permission';
      readonly toolName: string;
      readonly input: Record<string, unknown>;
      readonly options: Record<string, unknown>;
    }
  | { readonly kind: 'interrupt' };

export interface FixtureTurn {
  readonly input: string;
  readonly steps: FixtureStep[];
}

export interface FixtureSession {
  /** The CLI version the recording was made with. */
  readonly version: string;
  readonly resumed: boolean;
  readonly turns: FixtureTurn[];
}

function inputText(message: SDKUserMessage): string {
  const content = (message.message as { content?: unknown }).content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((block: { type?: string; text?: string }) => (block.type === 'text' ? block.text : ''))
    .join('');
}

// ----------------------------------------------------------------- recording

/** Wraps the real query so every session it starts is written down as it happens. */
export function recordingFactory(
  real: QueryFactory,
  onSession: (session: FixtureSession) => void,
  version: () => string,
): QueryFactory {
  return ({ prompt, options }) => {
    if (typeof prompt === 'string') return real({ prompt, options });
    const session: FixtureSession = {
      version: version(),
      resumed: options.resume !== undefined,
      turns: [],
    };
    onSession(session);
    const current = (): FixtureTurn | undefined => session.turns.at(-1);
    const wrappedPrompt: AsyncIterable<SDKUserMessage> = {
      async *[Symbol.asyncIterator]() {
        for await (const message of prompt) {
          session.turns.push({ input: inputText(message), steps: [] });
          yield message;
        }
      },
    };
    const canUseTool = options.canUseTool;
    const wrappedOptions: Options = {
      ...options,
      ...(canUseTool === undefined
        ? {}
        : {
            canUseTool: (toolName, input, extra) => {
              const { signal: _signal, ...rest } = extra;
              current()?.steps.push({ kind: 'permission', toolName, input, options: { ...rest } });
              return canUseTool(toolName, input, extra);
            },
          }),
    };
    const query = real({ prompt: wrappedPrompt, options: wrappedOptions });
    return {
      [Symbol.asyncIterator]: () => {
        const iterator = query[Symbol.asyncIterator]();
        return {
          next: async () => {
            const result = await iterator.next();
            if (!result.done) current()?.steps.push({ kind: 'message', message: result.value });
            return result;
          },
          return: async () => (await iterator.return?.()) ?? { done: true, value: undefined },
        };
      },
      interrupt: () => {
        current()?.steps.push({ kind: 'interrupt' });
        return query.interrupt();
      },
      setModel: (model) => query.setModel(model),
      setPermissionMode: (mode) => query.setPermissionMode(mode),
      applyFlagSettings: (settings) => query.applyFlagSettings(settings),
      initializationResult: () => query.initializationResult(),
      close: () => query.close(),
    } satisfies QueryLike;
  };
}

/**
 * Of the messages that describe the person's setup or account, only the
 * fields the driver reads are kept; other system messages (hooks, command
 * lists, plugin output) are dropped whole.
 */
const KEEP: Record<string, ReadonlySet<string> | null> = {
  'system/init': new Set(['type', 'subtype', 'session_id', 'model', 'permissionMode', 'uuid']),
  'system/status': new Set(['type', 'subtype', 'status', 'permissionMode', 'session_id', 'uuid']),
  'system/compact_boundary': new Set(['type', 'subtype', 'session_id', 'uuid']),
  stream_event: null,
  assistant: null,
  user: null,
  result: new Set([
    'type',
    'subtype',
    'is_error',
    'result',
    'errors',
    'duration_ms',
    'num_turns',
    'stop_reason',
    'terminal_reason',
    'queued_turn_count',
    'usage',
    'modelUsage',
    'session_id',
    'uuid',
  ]),
  rate_limit_event: new Set(['type', 'rate_limit_info', 'session_id', 'uuid']),
};
const KEEP_LIMIT_INFO = new Set([
  'status',
  'resetsAt',
  'rateLimitType',
  'utilization',
  'unifiedWindows',
]);

function pick(value: Record<string, unknown>, keys: ReadonlySet<string>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([key]) => keys.has(key)));
}

function keptMessage(message: Record<string, unknown>): Record<string, unknown> | null {
  const kind =
    message.type === 'system' ? `system/${String(message.subtype)}` : String(message.type);
  if (!(kind in KEEP)) return null;
  const keys = KEEP[kind];
  const kept = keys === null || keys === undefined ? message : pick(message, keys);
  const info = kept.rate_limit_info;
  if (typeof info === 'object' && info !== null) {
    return { ...kept, rate_limit_info: pick(info as Record<string, unknown>, KEEP_LIMIT_INFO) };
  }
  return kept;
}

/**
 * A recording without anything personal: no paths of this machine, no
 * emails, nothing about the person's setup (tools, servers, plugins,
 * commands, hooks) or account beyond plan usage.
 */
export function sanitize(session: FixtureSession, replace: Readonly<Record<string, string>>) {
  const turns = session.turns.map((turn) => ({
    input: turn.input,
    steps: turn.steps.flatMap((step): FixtureStep[] => {
      if (step.kind !== 'message') return [step];
      const message = keptMessage(step.message as Record<string, unknown>);
      return message === null ? [] : [{ kind: 'message', message }];
    }),
  }));
  let text = JSON.stringify({ ...session, turns }, null, 2);
  for (const [from, to] of Object.entries(replace)) {
    if (from === '') continue;
    for (const spelling of new Set([
      from,
      from.replaceAll('\\', '/'),
      JSON.stringify(from).slice(1, -1),
    ])) {
      text = text.split(spelling).join(to);
    }
  }
  text = text.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, 'person@example.com');
  return JSON.parse(text) as FixtureSession;
}

// -------------------------------------------------------------------- replay

export interface ReplayLog {
  readonly options: Options[];
  readonly controls: [string, unknown][];
  /** What the driver answered each recorded permission question with. */
  readonly permissions: unknown[];
  interrupts: number;
  /** Usage reports asked of the tool. */
  usageAsks?: number;
}

export function replayLog(): ReplayLog {
  return { options: [], controls: [], permissions: [], interrupts: 0 };
}

/**
 * A query that plays recorded sessions back. Each started session takes the
 * first unused recording whose `resumed` flag matches; each message the driver
 * sends plays the next recorded turn.
 */
export function replayFactory(
  sessions: readonly FixtureSession[],
  log?: ReplayLog,
  models: readonly unknown[] = [],
  /** The answer to the usage report request; absent, the query has no such request (an older tool). */
  usage?: () => unknown,
): QueryFactory {
  const unused = [...sessions];
  return ({ prompt, options }) => {
    log?.options.push(options);
    const resumed = options.resume !== undefined;
    const output: SDKMessage[] = [];
    let wake: (() => void) | null = null;
    let closed = false;
    let interrupted: (() => void) | null = null;
    let interruptRequested = false;
    const push = (message: unknown) => {
      output.push(message as SDKMessage);
      wake?.();
    };
    const play = async () => {
      if (typeof prompt === 'string') return;
      let index = 0;
      // A recording is taken by the first message, so a session that never
      // sends one (a start-up check) uses none.
      let fixture: FixtureSession | null | undefined;
      for await (const _message of prompt) {
        if (fixture === undefined) {
          const at = unused.findIndex((session) => session.resumed === resumed);
          fixture = at < 0 ? null : (unused.splice(at, 1)[0] ?? null);
        }
        const turn = fixture?.turns[index++];
        if (turn === undefined || closed) continue;
        for (const step of turn.steps) {
          if (closed) return;
          if (step.kind === 'message') {
            push(step.message);
            await new Promise((resolve) => setTimeout(resolve, 1));
          } else if (step.kind === 'interrupt') {
            if (!interruptRequested) {
              await new Promise<void>((resolve) => {
                interrupted = resolve;
              });
            }
          } else {
            const controller = new AbortController();
            const answer = await options.canUseTool?.(step.toolName, step.input, {
              ...(step.options as Parameters<NonNullable<Options['canUseTool']>>[2]),
              signal: controller.signal,
            });
            log?.permissions.push(answer);
          }
        }
      }
    };
    void play().catch(() => undefined);
    return {
      [Symbol.asyncIterator]: () => ({
        next: async () => {
          while (true) {
            const next = output.shift();
            if (next !== undefined) return { done: false, value: next };
            if (closed) return { done: true, value: undefined };
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
            wake = null;
          }
        },
      }),
      interrupt: async () => {
        if (log !== undefined) log.interrupts++;
        interruptRequested = true;
        (interrupted as (() => void) | null)?.();
        return undefined;
      },
      setModel: async (model) => {
        log?.controls.push(['model', model]);
      },
      setPermissionMode: async (mode) => {
        log?.controls.push(['permissionMode', mode]);
        return undefined;
      },
      applyFlagSettings: async (settings) => {
        log?.controls.push(['settings', settings]);
      },
      initializationResult: async () => ({ models }),
      ...(usage === undefined
        ? {}
        : {
            usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: async () => {
              if (closed) throw new Error('Query closed before response received');
              if (log !== undefined) log.usageAsks = (log.usageAsks ?? 0) + 1;
              return usage();
            },
          }),
      close: () => {
        closed = true;
        wake?.();
      },
    } satisfies QueryLike;
  };
}
