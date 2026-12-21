import { execFile } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { join } from 'node:path';
import { isPageAnswer } from '../../shared/preview';
import type { ProcessRow } from '../terminal/processes';

/**
 * Which local servers answer, and which process holds a port. Everything here
 * reads; nothing is started or stopped.
 */

const systemRoot = process.env.SystemRoot ?? 'C:\\Windows';
const NETSTAT = join(systemRoot, 'System32', 'netstat.exe');

/** A port this computer listens on, and the process that holds it. */
export interface Listening {
  readonly port: number;
  readonly pid: number;
}

/**
 * The listening TCP ports in `netstat -ano`'s table, reachable at this
 * computer's own address (loopback or every address). A listening row is told
 * by its empty far end (`0.0.0.0:0`, `[::]:0`), not by its state's word, which
 * Windows writes in its own language.
 */
export function parseNetstat(text: string): Listening[] {
  const found: Listening[] = [];
  for (const line of text.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 4 || parts[0]?.toUpperCase() !== 'TCP') continue;
    const local = parts[1] ?? '';
    const far = parts[2] ?? '';
    if (far !== '0.0.0.0:0' && far !== '[::]:0' && far !== '*:*') continue;
    const at = local.lastIndexOf(':');
    const address = local.slice(0, at);
    const port = Number(local.slice(at + 1));
    const pid = Number(parts.at(-1));
    if (!Number.isInteger(port) || port <= 0 || !Number.isInteger(pid) || pid <= 0) continue;
    if (!['0.0.0.0', '127.0.0.1', '[::]', '[::1]'].includes(address)) continue;
    if (!found.some((item) => item.port === port)) found.push({ port, pid });
  }
  return found;
}

/** The listening ports now; empty when the table cannot be read. */
export function listeningPorts(): Promise<Listening[]> {
  return new Promise((resolve) => {
    execFile(
      NETSTAT,
      ['-ano'],
      { windowsHide: true, timeout: 10_000, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout) => resolve(error ? [] : parseNetstat(stdout)),
    );
  });
}

/**
 * A process and the ones that started it, up the table while each parent is
 * still there. A parent that started after its child is another process that
 * took a freed id: the line stops there.
 */
export function ancestry(pid: number, table: ReadonlyMap<number, ProcessRow>): number[] {
  const line: number[] = [];
  let row = table.get(pid);
  while (row !== undefined && !line.includes(row.pid) && line.length < 64) {
    line.push(row.pid);
    const parent = table.get(row.parentPid);
    if (parent === undefined || parent.createdAt > row.createdAt) break;
    row = parent;
  }
  return line;
}

/** Who holds a port, as the preview counts it. */
export type Holder = 'ours' | 'theirs' | 'unknown';

export interface Lineage {
  /** Shells of the thread's own terminals. */
  readonly ours: ReadonlySet<number>;
  /** Shells of every other terminal of the app. */
  readonly theirs: ReadonlySet<number>;
  /** The app's own process that starts the tools. */
  readonly appPid: number;
  /**
   * A process the tools started (it descends from the app, not through a
   * terminal) counts as the thread's when it began at this moment.
   */
  readonly toolsStarted: (createdAt: number) => boolean;
}

/** Whether the thread started the process that holds a port. */
export function holderOf(
  pid: number,
  table: ReadonlyMap<number, ProcessRow>,
  lineage: Lineage,
): Holder {
  if (pid === lineage.appPid) return 'theirs';
  const line = ancestry(pid, table);
  for (const id of line) {
    if (lineage.ours.has(id)) return 'ours';
    if (lineage.theirs.has(id)) return 'theirs';
  }
  const row = table.get(pid);
  if (line.includes(lineage.appPid) && row !== undefined && lineage.toolsStarted(row.createdAt)) {
    return 'ours';
  }
  return line.includes(lineage.appPid) ? 'theirs' : 'unknown';
}

/**
 * One look at a server's `/`: `page` when it answers with a page, `other` for
 * any other answer, null when nothing answers in time. Only headers are read.
 */
export function probe(url: string, timeoutMs: number): Promise<'page' | 'other' | null> {
  return new Promise((resolve) => {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      resolve(null);
      return;
    }
    let done = false;
    const finish = (answer: 'page' | 'other' | null): void => {
      if (done) return;
      done = true;
      resolve(answer);
    };
    const secure = parsed.protocol === 'https:';
    const options = {
      host: parsed.hostname,
      port: parsed.port === '' ? (secure ? 443 : 80) : Number(parsed.port),
      path: '/',
      method: 'GET',
      headers: { accept: 'text/html,*/*;q=0.8' },
      timeout: timeoutMs,
      // A dev server's own certificate is made on this computer for itself.
      ...(secure ? { rejectUnauthorized: false } : {}),
    };
    const req = (secure ? httpsRequest : httpRequest)(options, (res) => {
      const type = res.headers['content-type'];
      finish(
        isPageAnswer(res.statusCode ?? 0, typeof type === 'string' ? type : null)
          ? 'page'
          : 'other',
      );
      res.destroy();
      req.destroy();
    });
    req.on('timeout', () => {
      req.destroy();
      finish(null);
    });
    req.on('error', () => finish(null));
    req.end();
  });
}
