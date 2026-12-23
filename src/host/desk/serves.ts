import { execFile } from 'node:child_process';
import { join } from 'node:path';
import type { DeskServes } from '../../shared/desk';
import { portsInUrls } from '../../shared/expo';
import { portOf } from '../../shared/preview';
import { detectProject, serves as servesExpo } from '../device';
import { ancestry, listeningPorts, parseNamedProcesses, probe } from '../preview/ports';
import type { ProcessRow } from '../terminal/processes';

/**
 * What a terminal's running command serves on this computer: only what answers, and only when the
 * process that holds the port was started in that terminal. An address a tool merely wrote about,
 * or another program's server on it, is not the terminal's.
 */

const PROBE_MS = 1500;
/** Two clocks tell when a program started: the app's own and the system's. */
const CLOCK_SLACK_MS = 2000;

/** Words of the Expo server that name no address of this computer (`exp://192.168…`). */
export const METRO_WAITS = /\bMetro waiting on\b|\bStarting Metro\b/i;

export interface ServesLook {
  /** The terminal's own process. */
  readonly pid: number;
  /** When it started: a program older than it was not started in it. */
  readonly since: number;
  /** The folder its command runs in. */
  readonly folder: string;
  /** Addresses it printed, oldest first. */
  readonly urls: readonly string[];
  /** The Expo server said it waits. */
  readonly metro: boolean;
  /**
   * A plain shell: what its own command printed and answers is taken at its word, and whose it is
   * is asked after (`isOwn`). Asking first took seconds on a computer at work, with the page up.
   * A coding tool writes about addresses that are not its own: there it is asked first.
   */
  readonly shell: boolean;
}

const POWERSHELL = join(
  process.env.SystemRoot ?? 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe',
);

/**
 * A process and the ones above it, up to `until`: asked one by one. The whole table took three
 * times as long (5.3 s against 1.6 s with this computer at work, 2026-12-22). One older than
 * `since` ends it: nothing above it can be `until`'s child.
 */
function processesUpTo(pid: number, until: number, since: number): Promise<ProcessRow[]> {
  const script = [
    `$id = ${pid}`,
    'for ($i = 0; $i -lt 32 -and $id -gt 0; $i++) {',
    '  $p = Get-CimInstance Win32_Process -Filter "ProcessId=$id"',
    '  if ($null -eq $p) { break }',
    '  $at = ([DateTimeOffset]$p.CreationDate).ToUnixTimeMilliseconds()',
    '  "{0} {1} {2} {3}" -f $p.ProcessId, $p.ParentProcessId, $at, $p.Name',
    `  if ($id -eq ${until} -or $at -lt ${Math.round(since - CLOCK_SLACK_MS)}) { break }`,
    '  $id = $p.ParentProcessId',
    '}',
  ].join('\n');
  return new Promise((resolve) => {
    execFile(
      POWERSHELL,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 30_000 },
      (error, stdout) => resolve(error ? [] : parseNamedProcesses(stdout)),
    );
  });
}

/** Whether the process that holds a port descends from `pid`; null when that cannot be read. */
async function holds(pid: number, port: number, since: number): Promise<boolean | null> {
  const holder = (await listeningPorts()).find((item) => item.port === port);
  if (holder === undefined) return null;
  if (holder.pid === pid) return true;
  const rows = await processesUpTo(holder.pid, pid, since);
  if (rows.length === 0) return null;
  return ancestry(holder.pid, new Map(rows.map((row) => [row.pid, row]))).includes(pid);
}

export async function lookForServer(look: ServesLook): Promise<DeskServes | null> {
  const printed = portsInUrls(look.urls).reverse();
  const project = look.metro || printed.length > 0 ? await detectProject(look.folder) : null;
  if (project !== null) {
    const others = look.metro ? project.ports.filter((port) => !printed.includes(port)) : [];
    for (const port of [...printed, ...others]) {
      if (!(await servesExpo(project.root, port, printed.includes(port)))) continue;
      // It named the folder; two terminals may have been asked to start the same app.
      const taken = look.shell && printed.includes(port);
      if (!taken && (await holds(look.pid, port, look.since)) === false) continue;
      return { kind: 'expo', url: `http://localhost:${port}` };
    }
  }
  for (const url of [...look.urls].reverse()) {
    const port = portOf(url);
    if (port === null || (await probe(url, PROBE_MS)) !== 'page') continue;
    if (look.shell || (await holds(look.pid, port, look.since)) === true)
      return { kind: 'web', url };
  }
  return null;
}

/** Whether what was found was started in the terminal of `pid`; null when that cannot be read. */
export async function isOwn(
  pid: number,
  since: number,
  found: DeskServes,
): Promise<boolean | null> {
  const port = portOf(found.url);
  return port === null ? null : holds(pid, port, since);
}

/** Whether what was found still answers. */
export async function stillServes(found: DeskServes): Promise<boolean> {
  return (await probe(found.url, PROBE_MS)) !== null;
}
