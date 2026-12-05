import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Logger } from '../../node/log';

/**
 * Process bookkeeping for terminals. Only PIDs the host started are ever
 * killed, and a PID from an earlier run is killed only when its start time
 * still matches what was recorded (a reused PID belongs to someone else).
 */

const systemRoot = process.env.SystemRoot ?? 'C:\\Windows';
const TASKKILL = join(systemRoot, 'System32', 'taskkill.exe');
const POWERSHELL = join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

/** Ends a process and every process it started (by PID tree). Resolves when taskkill returns. */
export function killTree(pid: number): Promise<void> {
  return new Promise((resolve) => {
    if (!Number.isInteger(pid) || pid <= 0) {
      resolve();
      return;
    }
    execFile(
      TASKKILL,
      ['/T', '/F', '/PID', String(pid)],
      { windowsHide: true, timeout: 10_000 },
      () => resolve(),
    );
  });
}

export interface ProcessRow {
  readonly pid: number;
  readonly parentPid: number;
  /** Creation time, ms since the epoch. */
  readonly createdAt: number;
}

/** Reads the process table (PID, parent, creation time). Slow (a PowerShell start): use rarely. */
export function processTable(): Promise<ProcessRow[]> {
  const script =
    'Get-CimInstance Win32_Process | ForEach-Object { "{0} {1} {2}" -f $_.ProcessId, $_.ParentProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() }';
  return new Promise((resolve) => {
    execFile(
      POWERSHELL,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 30_000, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout) => resolve(error ? [] : parseProcessTable(stdout)),
    );
  });
}

export function parseProcessTable(text: string): ProcessRow[] {
  const rows: ProcessRow[] = [];
  for (const line of text.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length !== 3) continue;
    const [pid, parentPid, createdAt] = parts.map((part) => Number(part));
    if (
      pid === undefined ||
      parentPid === undefined ||
      createdAt === undefined ||
      !Number.isInteger(pid) ||
      !Number.isInteger(parentPid) ||
      !Number.isFinite(createdAt)
    ) {
      continue;
    }
    rows.push({ pid, parentPid, createdAt });
  }
  return rows;
}

export interface LedgerEntry {
  readonly pid: number;
  /** When the host started it, ms since the epoch. */
  readonly startedAt: number;
}

export interface LedgerState {
  readonly entries: readonly LedgerEntry[];
  /** Last time the recording host was known alive, ms since the epoch. */
  readonly aliveAt: number;
}

/** How far a recorded start time may be from the process's real creation time. */
export const START_TOLERANCE_MS = 15_000;
/** How often a host with live terminals refreshes `aliveAt`. */
export const HEARTBEAT_MS = 60_000;

/**
 * The shells this host runs, on disk, so a host that crashed can have its
 * leftovers cleaned up at the next start. While terminals exist the file's
 * `aliveAt` is refreshed once a minute; that bounds which children of a dead
 * shell can be ours.
 */
export class PidLedger {
  readonly #file: string;
  readonly #entries = new Map<number, LedgerEntry>();
  #heartbeat: ReturnType<typeof setInterval> | undefined;

  constructor(file: string) {
    this.#file = file;
  }

  /** What an earlier run left. */
  readPrevious(): LedgerState {
    try {
      const parsed = JSON.parse(readFileSync(this.#file, 'utf8')) as Partial<LedgerState>;
      const entries = Array.isArray(parsed.entries)
        ? parsed.entries.filter(
            (entry): entry is LedgerEntry =>
              typeof entry === 'object' &&
              entry !== null &&
              Number.isInteger(entry.pid) &&
              Number.isFinite(entry.startedAt),
          )
        : [];
      const aliveAt = typeof parsed.aliveAt === 'number' ? parsed.aliveAt : 0;
      return { entries, aliveAt };
    } catch {
      return { entries: [], aliveAt: 0 };
    }
  }

  add(entry: LedgerEntry): void {
    this.#entries.set(entry.pid, entry);
    this.#save();
    if (this.#heartbeat === undefined) {
      this.#heartbeat = setInterval(() => this.#save(), HEARTBEAT_MS);
      this.#heartbeat.unref();
    }
  }

  remove(pid: number): void {
    if (!this.#entries.delete(pid)) return;
    this.#save();
    if (this.#entries.size === 0) this.#stopHeartbeat();
  }

  clear(): void {
    this.#entries.clear();
    this.#stopHeartbeat();
    this.#save();
  }

  #stopHeartbeat(): void {
    clearInterval(this.#heartbeat);
    this.#heartbeat = undefined;
  }

  #save(): void {
    mkdirSync(dirname(this.#file), { recursive: true });
    const state: LedgerState = { entries: [...this.#entries.values()], aliveAt: Date.now() };
    const temp = `${this.#file}.tmp`;
    writeFileSync(temp, JSON.stringify(state));
    renameSync(temp, this.#file);
  }
}

/**
 * Which PIDs to end for a crashed run: a recorded shell that is still alive
 * with a matching start time (its tree goes with it); for a shell that is gone,
 * the children it left behind, created while that host was alive — and never
 * anything under a PID that now belongs to another process.
 */
export function orphanRoots(state: LedgerState, table: readonly ProcessRow[]): number[] {
  const byPid = new Map(table.map((row) => [row.pid, row]));
  const until = state.aliveAt + HEARTBEAT_MS + START_TOLERANCE_MS;
  const roots: number[] = [];
  for (const entry of state.entries) {
    const live = byPid.get(entry.pid);
    if (live !== undefined) {
      if (Math.abs(live.createdAt - entry.startedAt) <= START_TOLERANCE_MS) roots.push(entry.pid);
      continue; // a reused PID: not ours, and neither are its children
    }
    for (const row of table) {
      if (
        row.parentPid === entry.pid &&
        row.createdAt >= entry.startedAt - START_TOLERANCE_MS &&
        row.createdAt <= until
      ) {
        roots.push(row.pid);
      }
    }
  }
  return roots;
}

/** Ends what a crashed run left behind. Returns the PIDs it ended. */
export async function cleanOrphans(state: LedgerState, log: Logger): Promise<number[]> {
  if (state.entries.length === 0) return [];
  const table = await processTable();
  const roots = orphanRoots(state, table);
  for (const pid of roots) await killTree(pid);
  if (roots.length > 0) log.info('ended leftover terminal processes', { count: roots.length });
  return roots;
}
