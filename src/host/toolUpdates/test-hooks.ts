/**
 * `COMPLOT_TEST_TOOL_UPDATES` (JSON: providerId, tool, feed, delayMs) puts a stand-in in place of a
 * tool for the update check: `tool` is a script that prints a version for `--version` and
 * changes it for `update`, `feed` a loopback address that answers with the newest version as
 * text. Nothing real is read or updated. Main never forwards `COMPLOT_TEST_*` to a packaged
 * build.
 */
import { execFile } from 'node:child_process';
import { versionIn } from '../../shared/toolUpdates';
import type { Plan } from './plans';
import { quoted } from './plans';

export interface StandIn {
  readonly providerId: string;
  readonly tool: string;
  readonly feed: string;
  /** The wait before the first check, instead of half a minute. */
  readonly delayMs?: number;
}

export function standInOf(
  raw: string | undefined,
  log: { error(message: string, data?: Record<string, unknown>): void },
): StandIn | null {
  if (raw === undefined || raw === '') return null;
  try {
    const value = JSON.parse(raw) as Partial<StandIn>;
    const { providerId, tool, feed } = value;
    if (typeof providerId !== 'string' || typeof tool !== 'string' || typeof feed !== 'string') {
      throw new Error('providerId, tool and feed are needed');
    }
    const url = new URL(feed);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') {
      throw new Error('the stand-in feed must be on 127.0.0.1');
    }
    const delayMs =
      typeof value.delayMs === 'number' && value.delayMs >= 0 ? value.delayMs : undefined;
    return { providerId, tool, feed, ...(delayMs === undefined ? {} : { delayMs }) };
  } catch (error) {
    log.error('invalid COMPLOT_TEST_TOOL_UPDATES', { error });
    return null;
  }
}

export function standInPlan(standIn: StandIn): Plan {
  return {
    install: 'native',
    feed: { kind: 'text', url: standIn.feed },
    command: `& ${quoted(standIn.tool)} update`,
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
