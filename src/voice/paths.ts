import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { ENGINE_VERSION, type LocalModelId } from '../shared/voice';
import { catalog, type LocalModel } from './catalog';

/**
 * Where voice keeps its files. Shared by main, the host and the speech process.
 *
 * Models are large and belong to this computer, so they never live in a
 * roaming profile: when the data folder is the default one under
 * `%APPDATA%`, models go to the same name under `%LOCALAPPDATA%`. A data
 * folder chosen with `COMPLOT_DATA_DIR` keeps its models inside it.
 *
 * Paths may hold any characters: the engine opens wide-character paths
 * (checked on Windows with a non-ASCII folder), so no ASCII copy is needed.
 */
export interface VoicePaths {
  /** One folder per model, plus `vad/`. */
  readonly models: string;
  /** Small state: speed measurements, the engine's last device, a GPU failure, keys. */
  readonly state: string;
}

export function voicePaths(dataDir: string, env: NodeJS.ProcessEnv = process.env): VoicePaths {
  const data = resolve(dataDir);
  const roaming = env.APPDATA === undefined ? null : resolve(env.APPDATA);
  const local = env.LOCALAPPDATA;
  const inRoaming = roaming !== null && dirname(data).toLowerCase() === roaming.toLowerCase();
  const models =
    inRoaming && local !== undefined && local !== ''
      ? join(resolve(local), basename(data), 'speech-models')
      : join(data, 'speech-models');
  return { models, state: join(data, 'voice') };
}

export function modelFolder(paths: VoicePaths, id: LocalModelId): string {
  return join(paths.models, id);
}

export function modelFile(paths: VoicePaths, model: LocalModel): string {
  return join(paths.models, model.id, model.file);
}

export function vadFile(paths: VoicePaths): string {
  return join(paths.models, 'vad', catalog.vad.file);
}

export function keyFile(paths: VoicePaths, provider: string): string {
  return join(paths.state, 'keys', `${provider}.key`);
}

// ------------------------------------------------------------- state files

/** This PC's measured speed per model (written by the speech process). */
export interface SpeedRecord {
  readonly secondsPer30: number;
  readonly backend: 'cpu' | 'gpu';
  readonly device: string;
  readonly engine: string;
  readonly memoryMB: number | null;
  readonly at: number;
}

/** Where the engine ran last (written by the speech process on every load). */
export interface EngineRecord {
  readonly backend: 'cpu' | 'gpu';
  readonly device: string;
  readonly engine: string;
  readonly at: number;
}

/** The graphics processor stopped the engine (written by main). */
export interface GpuFailure {
  readonly at: number;
  readonly engine: string;
  readonly reason: string;
}

export const STATE_FILES = {
  speed: 'speed.json',
  engine: 'engine.json',
  gpuFailure: 'gpu-failed.json',
} as const;

export function statePath(paths: VoicePaths, name: keyof typeof STATE_FILES): string {
  return join(paths.state, STATE_FILES[name]);
}

/** Reads a small JSON file; `null` when it is missing or unreadable. */
export function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as unknown;
  } catch {
    return null;
  }
}

/** Writes a small JSON file through a temporary name, so readers never see half of it. */
export function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(value));
  renameSync(temporary, file);
}

function isBackend(value: unknown): value is 'cpu' | 'gpu' {
  return value === 'cpu' || value === 'gpu';
}

export function parseSpeeds(value: unknown): Partial<Record<LocalModelId, SpeedRecord>> {
  if (typeof value !== 'object' || value === null) return {};
  const out: Partial<Record<LocalModelId, SpeedRecord>> = {};
  for (const model of catalog.local) {
    const entry = (value as Record<string, unknown>)[model.id] as Record<string, unknown> | null;
    if (typeof entry !== 'object' || entry === null) continue;
    const { secondsPer30, backend, device, engine, memoryMB, at } = entry;
    if (typeof secondsPer30 !== 'number' || !(secondsPer30 > 0) || !isBackend(backend)) continue;
    if (typeof device !== 'string' || typeof engine !== 'string' || typeof at !== 'number')
      continue;
    out[model.id] = {
      secondsPer30,
      backend,
      device,
      engine,
      memoryMB: typeof memoryMB === 'number' ? memoryMB : null,
      at,
    };
  }
  return out;
}

export function parseEngine(value: unknown): EngineRecord | null {
  if (typeof value !== 'object' || value === null) return null;
  const { backend, device, engine, at } = value as Record<string, unknown>;
  if (!isBackend(backend) || typeof device !== 'string' || typeof engine !== 'string') return null;
  return { backend, device, engine, at: typeof at === 'number' ? at : 0 };
}

/**
 * What is remembered when the graphics processor stops the engine: the device,
 * by the name Settings shows it under. The exit code belongs to the log.
 */
export function gpuFailureOf(device: string, at: number): GpuFailure {
  return { at, engine: ENGINE_VERSION, reason: device };
}

export function parseGpuFailure(value: unknown): GpuFailure | null {
  if (typeof value !== 'object' || value === null) return null;
  const { at, engine, reason } = value as Record<string, unknown>;
  if (typeof at !== 'number' || typeof engine !== 'string' || typeof reason !== 'string') {
    return null;
  }
  return { at, engine, reason };
}
