import type { DeskServes } from '../../shared/desk';
import { portsInUrls } from '../../shared/expo';
import { portOf } from '../../shared/preview';
import { detectProject, serves as servesExpo } from '../device';
import { ancestry, listeningPorts, namedProcesses, probe } from '../preview/ports';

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

/** Whether the process that holds a port descends from `pid`; null when that cannot be read. */
async function holds(pid: number, port: number): Promise<boolean | null> {
  const holder = (await listeningPorts()).find((item) => item.port === port);
  if (holder === undefined) return null;
  if (holder.pid === pid) return true;
  const rows = await namedProcesses();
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
