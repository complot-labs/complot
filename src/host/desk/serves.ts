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

/** Words of the Expo server that name no address of this computer (`exp://192.168…`). */
export const METRO_WAITS = /\bMetro waiting on\b|\bStarting Metro\b/i;

export interface ServesLook {
  /** The terminal's own process. */
  readonly pid: number;
  /** The folder its command runs in. */
  readonly folder: string;
  /** Addresses it printed, oldest first. */
  readonly urls: readonly string[];
  /** The Expo server said it waits. */
  readonly metro: boolean;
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
 * times as long (5.3 s against 1.6 s with this computer at work, 2026-12-22).
 */
function processesUpTo(pid: number, until: number): Promise<ProcessRow[]> {
  const script = [
    `$id = ${pid}`,
    'for ($i = 0; $i -lt 32 -and $id -gt 0; $i++) {',
    '  $p = Get-CimInstance Win32_Process -Filter "ProcessId=$id"',
    '  if ($null -eq $p) { break }',
    '  "{0} {1} {2} {3}" -f $p.ProcessId, $p.ParentProcessId, ([DateTimeOffset]$p.CreationDate).ToUnixTimeMilliseconds(), $p.Name',
    `  if ($id -eq ${until}) { break }`,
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
async function holds(pid: number, port: number): Promise<boolean | null> {
  const holder = (await listeningPorts()).find((item) => item.port === port);
  if (holder === undefined) return null;
  if (holder.pid === pid) return true;
  const rows = await processesUpTo(holder.pid, pid);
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
      if ((await holds(look.pid, port)) === false) continue;
      return { kind: 'expo', url: `http://localhost:${port}` };
    }
  }
  for (const url of [...look.urls].reverse()) {
    const port = portOf(url);
    if (port === null || (await probe(url, PROBE_MS)) !== 'page') continue;
    if ((await holds(look.pid, port)) === true) return { kind: 'web', url };
  }
  return null;
}

/** Whether what was found still answers. */
export async function stillServes(found: DeskServes): Promise<boolean> {
  return (await probe(found.url, PROBE_MS)) !== null;
}
