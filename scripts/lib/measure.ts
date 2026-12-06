import { execFile } from 'node:child_process';
import { cpus } from 'node:os';
import type { ElectronApplication } from '@playwright/test';

/**
 * What the measuring scripts read from the running app and from the machine:
 * processor time per process of the app (from the app's own metrics), memory,
 * how busy the whole machine is, and the tree of processes the app started.
 */

export interface ProcessReading {
  readonly type: string;
  readonly name: string;
  readonly pid: number;
  /** Seconds of processor time used since the process began. */
  readonly cpuSeconds: number;
  /** Working set, in MB. */
  readonly workingSetMB: number;
}

export interface Reading {
  readonly at: number;
  readonly processes: readonly ProcessReading[];
}

export function read(app: ElectronApplication): Promise<Reading> {
  return app
    .evaluate(({ app: electronApp }) =>
      electronApp.getAppMetrics().map((metric) => ({
        type: metric.type,
        name: metric.name ?? metric.serviceName ?? '',
        pid: metric.pid,
        cpuSeconds: metric.cpu.cumulativeCPUUsage ?? 0,
        workingSetMB: metric.memory.workingSetSize / 1024,
      })),
    )
    .then((processes) => ({ at: performance.now(), processes }));
}

export const round = (value: number, places = 2): number => {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
};

export type Picker = (entry: ProcessReading) => boolean;

export const isWindow =
  (rendererPid: number | undefined): Picker =>
  (entry) =>
    entry.type === 'Tab' && (rendererPid === undefined || entry.pid === rendererPid);
export const isGpu: Picker = (entry) => entry.type === 'GPU';
export const isHost: Picker = (entry) => entry.type === 'Utility' && /host/i.test(entry.name);
export const isMain: Picker = (entry) => entry.type === 'Browser';

/** Share of one core, in percent, that the picked processes used between two readings. */
export function cpuShare(before: Reading, after: Reading, pick: Picker): number {
  const seconds = (after.at - before.at) / 1000;
  let used = 0;
  for (const entry of after.processes) {
    if (!pick(entry)) continue;
    const start = before.processes.find((other) => other.pid === entry.pid);
    used += entry.cpuSeconds - (start?.cpuSeconds ?? entry.cpuSeconds);
  }
  return round((used / Math.max(0.001, seconds)) * 100);
}

/** Working set of the picked processes at a reading, in MB. */
export function memoryOf(reading: Reading, pick: Picker): number {
  return Math.round(
    reading.processes.filter(pick).reduce((sum, entry) => sum + entry.workingSetMB, 0),
  );
}

export interface CpuRow {
  readonly seconds: number;
  /** Shares of one core, in percent. */
  readonly all: number;
  readonly window: number;
  readonly gpu: number;
  readonly host: number;
  readonly main: number;
  /** Working set at the end, in MB. */
  readonly memory: {
    readonly all: number;
    readonly window: number;
    readonly gpu: number;
    readonly host: number;
    readonly main: number;
  };
  /** How busy the whole machine was meanwhile, all cores together, in percent. */
  readonly machine: number;
}

/** What the app used while `work` ran (or for `ms` when it is a number). */
export async function cpuOver(
  app: ElectronApplication,
  work: number | (() => Promise<unknown>),
  rendererPid?: number,
): Promise<CpuRow> {
  const load = machineSample();
  const before = await read(app);
  if (typeof work === 'number') await new Promise((done) => setTimeout(done, work));
  else await work();
  const after = await read(app);
  const machine = load();
  const all: Picker = (entry) => entry.type !== 'Tab' || isWindow(rendererPid)(entry);
  return {
    seconds: round((after.at - before.at) / 1000, 1),
    all: cpuShare(before, after, all),
    window: cpuShare(before, after, isWindow(rendererPid)),
    gpu: cpuShare(before, after, isGpu),
    host: cpuShare(before, after, isHost),
    main: cpuShare(before, after, isMain),
    memory: {
      all: memoryOf(after, all),
      window: memoryOf(after, isWindow(rendererPid)),
      gpu: memoryOf(after, isGpu),
      host: memoryOf(after, isHost),
      main: memoryOf(after, isMain),
    },
    machine,
  };
}

/** Starts a sample of the whole machine's load; the returned function ends it (percent of all cores). */
export function machineSample(): () => number {
  const start = cpus().map((cpu) => cpu.times);
  return () => {
    let busy = 0;
    let total = 0;
    cpus().forEach((cpu, index) => {
      const was = start[index];
      if (was === undefined) return;
      const idle = cpu.times.idle - was.idle;
      const all =
        cpu.times.user -
        was.user +
        (cpu.times.sys - was.sys) +
        (cpu.times.irq - was.irq) +
        (cpu.times.nice - was.nice) +
        idle;
      busy += all - idle;
      total += all;
    });
    return total === 0 ? 0 : round((busy / total) * 100, 1);
  };
}

/** How busy the machine is right now, over `ms`, in percent of all cores. */
export async function machineLoad(ms = 3000): Promise<number> {
  const done = machineSample();
  await new Promise((resolve) => setTimeout(resolve, ms));
  return done();
}

export function formatCpu(label: string, row: CpuRow): string {
  return [
    label.padEnd(52),
    `cpu ${String(row.all).padStart(6)} % (window ${row.window}, gpu ${row.gpu}, host ${row.host}, main ${row.main})`,
    `memory ${row.memory.all} MB (window ${row.memory.window}, gpu ${row.memory.gpu}, host ${row.memory.host}, main ${row.memory.main})`,
    `machine ${row.machine} %`,
  ].join('  ·  ');
}

export interface OsProcess {
  readonly pid: number;
  readonly parentPid: number;
  readonly name: string;
  /** Creation time, ms since the epoch: with the PID it names one process for good. */
  readonly createdAt: number;
}

/** Every process on the machine (PID, parent, name, creation time). Slow: a PowerShell start. */
export function processTable(): Promise<OsProcess[]> {
  const script =
    'Get-CimInstance Win32_Process | ForEach-Object { "{0}|{1}|{2}|{3}" -f $_.ProcessId, $_.ParentProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds(), $_.Name }';
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 60_000, maxBuffer: 32 * 1024 * 1024 },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        const rows: OsProcess[] = [];
        for (const line of stdout.split(/\r?\n/)) {
          const [pid, parentPid, createdAt, name] = line.trim().split('|');
          if (pid === undefined || name === undefined) continue;
          rows.push({
            pid: Number(pid),
            parentPid: Number(parentPid),
            createdAt: Number(createdAt),
            name,
          });
        }
        resolve(rows);
      },
    );
  });
}

/** The process `rootPid` and everything it started, from one reading of the table. */
export function treeOf(table: readonly OsProcess[], rootPid: number): OsProcess[] {
  const byParent = new Map<number, OsProcess[]>();
  for (const row of table) {
    const list = byParent.get(row.parentPid) ?? [];
    list.push(row);
    byParent.set(row.parentPid, list);
  }
  const root = table.find((row) => row.pid === rootPid);
  if (root === undefined) return [];
  const out: OsProcess[] = [root];
  for (let index = 0; index < out.length; index++) {
    const parent = out[index] as OsProcess;
    for (const child of byParent.get(parent.pid) ?? []) {
      // A child is younger than its parent; an older one only reuses a dead parent's PID.
      if (child.createdAt >= parent.createdAt && !out.includes(child)) out.push(child);
    }
  }
  return out;
}

/** Which of these processes still run (same PID and the same creation time). */
export function stillRunning(
  table: readonly OsProcess[],
  processes: readonly OsProcess[],
): OsProcess[] {
  return processes.filter((process) =>
    table.some((row) => row.pid === process.pid && row.createdAt === process.createdAt),
  );
}
