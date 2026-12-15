/**
 * `COMPLOT_TEST_TOOL_UPDATES` puts stand-ins in place of tools for the update check (JSON): one
 * `{ providerId, tool, feed, delayMs? }`, or `{ tools: [{ providerId, tool, feed, name? }…],
 * delayMs?, limitMs?, questionMs? }`. `tool` is a script that prints a version for `--version`
 * and runs its update for `update`; `feed` a loopback address that answers with the newest
 * version as text; the limits shorten the runner's (`runner.ts`) so a test sees a hang or a
 * question end. A stand-in with a `name` for a tool that is not loaded is checked as that tool
 * (nothing else of it exists: no card, no thread), so a picture can show more tools than the
 * recorded ones without starting a real one. Nothing real is read or updated. Main never
 * forwards `COMPLOT_TEST_*` to a packaged build.
 */
import { execFile } from 'node:child_process';
import { dirname } from 'node:path';
import type { ProviderStatus } from '../../shared/sessions';
import { versionIn } from '../../shared/toolUpdates';
import { commandLine, type Launch, type NpmMove, type Plan } from './plans';

export interface StandIn {
  readonly providerId: string;
  readonly tool: string;
  readonly feed: string;
  /** The tool's name, for a stand-in of a tool that is not loaded. */
  readonly name?: string;
  /** Where its maker publishes its next major: the stand-in is checked with major 1. */
  readonly next?: string;
  /** The major it is checked with instead of 1. */
  readonly checked?: number;
  /** Its install moves to its next major's package with a stand-in npm (`standin-npm.ts`). */
  readonly move?: NpmMove;
}

export interface StandIns {
  readonly tools: readonly StandIn[];
  /** The wait before the first check, instead of half a minute. */
  readonly delayMs?: number;
  /** The longest an update runs, instead of ten minutes. */
  readonly limitMs?: number;
  /** The silence after a question that ends an update, instead of twenty seconds. */
  readonly questionMs?: number;
}

function standIn(value: unknown): StandIn {
  const { providerId, tool, feed, name, next, checked, move } = (value ?? {}) as Partial<StandIn>;
  if (typeof providerId !== 'string' || typeof tool !== 'string' || typeof feed !== 'string') {
    throw new Error('providerId, tool and feed are needed');
  }
  const url = new URL(feed);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') {
    throw new Error('the stand-in feed must be on 127.0.0.1');
  }
  if (typeof next === 'string' && new URL(next).hostname !== '127.0.0.1') {
    throw new Error('the stand-in next feed must be on 127.0.0.1');
  }
  return {
    providerId,
    tool,
    feed,
    ...(typeof name === 'string' ? { name } : {}),
    ...(typeof next === 'string' ? { next } : {}),
    ...(typeof checked === 'number' ? { checked } : {}),
    ...(isMove(move) ? { move } : {}),
  };
}

function isMove(value: unknown): value is NpmMove {
  const move = value as Partial<NpmMove> | undefined;
  return (
    typeof move?.prefix === 'string' &&
    typeof move.from === 'string' &&
    typeof move.to === 'string' &&
    typeof move.npm === 'string'
  );
}

function ms(value: unknown): number | undefined {
  return typeof value === 'number' && value >= 0 ? value : undefined;
}

export function standInsOf(
  raw: string | undefined,
  log: { error(message: string, data?: Record<string, unknown>): void },
): StandIns | null {
  if (raw === undefined || raw === '') return null;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    const tools = Array.isArray(value.tools) ? value.tools.map(standIn) : [standIn(value)];
    const delayMs = ms(value.delayMs);
    const limitMs = ms(value.limitMs);
    const questionMs = ms(value.questionMs);
    return {
      tools,
      ...(delayMs === undefined ? {} : { delayMs }),
      ...(limitMs === undefined ? {} : { limitMs }),
      ...(questionMs === undefined ? {} : { questionMs }),
    };
  } catch (error) {
    log.error('invalid COMPLOT_TEST_TOOL_UPDATES', { error });
    return null;
  }
}

/** The named stand-ins of tools that are not loaded, as the check sees a tool. */
export function standInProviders(
  standIns: StandIns | null,
  loaded: readonly ProviderStatus[],
): ProviderStatus[] {
  const ids = new Set(loaded.map((provider) => provider.id));
  return (standIns?.tools ?? [])
    .filter((tool) => tool.name !== undefined && !ids.has(tool.providerId))
    .map((tool) => ({
      id: tool.providerId,
      name: tool.name ?? tool.providerId,
      state: 'ready',
      reason: null,
      version: null,
      path: null,
      account: null,
      capabilities: [],
      missing: {},
    }));
}

export function standInPlan(standIn: StandIn): Plan {
  const launch: Launch = { file: standIn.tool, args: ['update'] };
  return {
    install: 'native',
    feed: { kind: 'text', url: standIn.feed },
    launch,
    command: commandLine(launch),
    folder: dirname(standIn.tool),
    ...(standIn.next === undefined
      ? {}
      : {
          major: {
            checked: standIn.checked ?? 1,
            successor: {
              feed: { kind: 'text', url: standIn.next },
              command: 'tool upgrade --major',
              convertsData: true,
            },
          },
        }),
    ...(standIn.move === undefined ? {} : { move: standIn.move }),
  };
}

/** The stand-in's own `--version`, as a driver reads a tool's. */
export function standInVersion(standIn: StandIn): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      process.env.ComSpec ?? 'cmd.exe',
      // `/s` takes the outer quotes away, so the path keeps its own.
      ['/d', '/s', '/c', `""${standIn.tool}" --version"`],
      { windowsHide: true, timeout: 10_000, windowsVerbatimArguments: true },
      (error, stdout) => resolve(error ? null : versionIn(String(stdout))),
    );
  });
}
