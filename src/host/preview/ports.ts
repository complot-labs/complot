import { execFile } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { join } from 'node:path';
import { isPageAnswer } from '../../shared/preview';
import type { ProcessRow } from '../terminal/processes';

/** A row of the process table with its program's file name, when known. */
export type NamedProcess = ProcessRow & { readonly name?: string };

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

const POWERSHELL = join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

/** The process table with each program's name. Slow (a PowerShell start): once per look. */
export function namedProcesses(): Promise<NamedProcess[]> {
  const script =
    'Get-CimInstance Win32_Process | ForEach-Object { "{0} {1} {2} {3}" -f $_.ProcessId, $_.ParentProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds(), $_.Name }';
  return new Promise((resolve) => {
    execFile(
      POWERSHELL,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 30_000, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout) => resolve(error ? [] : parseNamedProcesses(stdout)),
    );
  });
}

export function parseNamedProcesses(text: string): NamedProcess[] {
  const rows: NamedProcess[] = [];
  for (const line of text.split(/\r?\n/)) {
    const [pid, parentPid, createdAt, ...rest] = line.trim().split(/\s+/);
    const row = { pid: Number(pid), parentPid: Number(parentPid), createdAt: Number(createdAt) };
    if (!Number.isInteger(row.pid) || !Number.isInteger(row.parentPid)) continue;
    if (!Number.isFinite(row.createdAt)) continue;
    rows.push({ ...row, name: rest.join(' ').toLowerCase() });
  }
  return rows;
}

/** Programs a tool runs a command through. */
const SHELLS = new Set([
  'cmd.exe',
  'powershell.exe',
  'pwsh.exe',
  'bash.exe',
  'sh.exe',
  'zsh.exe',
  'dash.exe',
  'fish.exe',
  'nu.exe',
]);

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

/**
 * The process ran through a shell a tool started: a server a command of the
 * tool runs. A tool's own processes (its launcher, its own local server) are
 * not: the shell that starts a tool is the app's child, or another shell's.
 */
function ranByCommand(
  line: readonly number[],
  table: ReadonlyMap<number, NamedProcess>,
  appPid: number,
): boolean {
  const shell = (id: number | undefined): boolean => {
    const name = id === undefined ? undefined : table.get(id)?.name;
    return name !== undefined && SHELLS.has(name);
  };
  // Only the processes between the port's holder and the app: whatever started the app (a
  // shell, recorded) says nothing of the tool's work.
  const top = line.indexOf(appPid);
  for (let i = 1; i < top - 1; i++) {
    if (shell(line[i]) && !shell(line[i + 1])) return true;
  }
  return false;
}

/** Whether the thread started the process that holds a port. */
export function holderOf(
  pid: number,
  table: ReadonlyMap<number, NamedProcess>,
  lineage: Lineage,
): Holder {
  if (pid === lineage.appPid) return 'theirs';
  const line = ancestry(pid, table);
  for (const id of line) {
    if (lineage.ours.has(id)) return 'ours';
    if (lineage.theirs.has(id)) return 'theirs';
  }
  const row = table.get(pid);
  if (
    line.includes(lineage.appPid) &&
    row !== undefined &&
    lineage.toolsStarted(row.createdAt) &&
    ranByCommand(line, table, lineage.appPid)
  ) {
    return 'ours';
  }
  return line.includes(lineage.appPid) ? 'theirs' : 'unknown';
}

/**
 * The ports a thread's work holds, the newest first: a process it started
 * (`holderOf`), or one whose line to whoever started it is cut (a command left
 * in a shell of its own that has ended) when the turn named its port and it
 * began in the turn while this folder alone was worked on.
 */
export function threadPorts(
  listening: readonly Listening[],
  table: ReadonlyMap<number, NamedProcess>,
  lineage: Lineage,
  named: ReadonlySet<number>,
  skip: ReadonlySet<number>,
): Listening[] {
  return listening
    .filter((item) => {
      if (skip.has(item.port)) return false;
      const holder = holderOf(item.pid, table, lineage);
      if (holder === 'ours') return true;
      const row = table.get(item.pid);
      return (
        holder === 'unknown' &&
        named.has(item.port) &&
        row !== undefined &&
        lineage.toolsStarted(row.createdAt)
      );
    })
    .sort((a, b) => (table.get(b.pid)?.createdAt ?? 0) - (table.get(a.pid)?.createdAt ?? 0));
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
