import { randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, isAbsolute, join, normalize, resolve } from 'node:path';
import type { Logger } from '../../node/log';
import type { RepoInfo } from '../../shared/git';
import type {
  Project,
  ProjectGit,
  ProjectSettings,
  ProjectsDomain,
  RunScript,
} from '../../shared/projects';
import { RpcError } from '../../shared/rpc/errors';
import type { ProjectsForGit } from '../git/service';
import { isInside, samePath } from '../git/validate';
import type { Database } from '../kernel/database';

type Events = ProjectsDomain['events'];

interface Row {
  id: string;
  path: string;
  name: string;
  sort: number;
  pinned: number;
  created_at: number;
  last_opened_at: number | null;
  settings: string;
  git: string | null;
}

export const projectsMigrations = [
  {
    name: 'create-projects',
    up: `
      CREATE TABLE projects_projects (
        id TEXT PRIMARY KEY,
        path TEXT NOT NULL,
        path_key TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        sort INTEGER NOT NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        last_opened_at INTEGER,
        settings TEXT NOT NULL DEFAULT '{}',
        git TEXT
      ) STRICT;
    `,
  },
] as const;

export interface ProjectsServiceOptions {
  readonly db: Database;
  readonly log: Logger;
  readonly emit: <E extends keyof Events & string>(event: E, payload: Events[E]) => void;
  /** Reads git facts of a folder; `null` when git is not available. */
  readonly inspect: (folder: string) => Promise<RepoInfo | null>;
}

const NO_GIT: ProjectGit = {
  isRepository: false,
  root: null,
  isSubfolder: false,
  defaultBranch: null,
  remotes: [],
  repo: null,
  detectedAt: 0,
};

function pathKey(path: string): string {
  return process.platform === 'win32' ? path.toLowerCase() : path;
}

/** The projects the person added. Never deletes or moves their files. */
export class ProjectsService {
  readonly #options: ProjectsServiceOptions;
  readonly #scripts = new Map<string, { at: number; scripts: RunScript[] }>();
  /** Projects whose git facts are being read, by id. */
  readonly #detecting = new Map<string, Promise<void>>();
  readonly #removed = new Set<(id: string) => void>();

  constructor(options: ProjectsServiceOptions) {
    this.#options = options;
  }

  /** For the git domain: the project settings that apply to a folder. */
  readonly forGit: ProjectsForGit = {
    forFolder: (folder) => {
      const row = this.#rows().find((item) => {
        if (samePath(item.path, folder)) return true;
        const git = this.#git(item);
        return git.root !== null && samePath(git.root, folder);
      });
      if (row === undefined) return null;
      const settings = this.#settings(row);
      return {
        name: row.name,
        baseBranch: settings.baseBranch,
        setupScript: settings.setupScript,
        copyFiles: settings.copyFiles,
      };
    },
  };

  #rows(): Row[] {
    return this.#options.db
      .prepare(
        'SELECT id, path, name, sort, pinned, created_at, last_opened_at, settings, git FROM projects_projects ORDER BY pinned DESC, sort ASC',
      )
      .all() as unknown as Row[];
  }

  #row(id: string): Row {
    const row = this.#options.db
      .prepare(
        'SELECT id, path, name, sort, pinned, created_at, last_opened_at, settings, git FROM projects_projects WHERE id = ?',
      )
      .get(id) as unknown as Row | undefined;
    if (row === undefined)
      throw new RpcError('projects.not_found', 'The project does not exist', { id });
    return row;
  }

  #git(row: Row): ProjectGit {
    if (row.git === null) return NO_GIT;
    try {
      return { ...NO_GIT, ...(JSON.parse(row.git) as Partial<ProjectGit>) };
    } catch {
      return NO_GIT;
    }
  }

  #settings(row: Row): ProjectSettings {
    let stored: Partial<ProjectSettings> = {};
    try {
      stored = JSON.parse(row.settings) as Partial<ProjectSettings>;
    } catch {
      stored = {};
    }
    const git = this.#git(row);
    return {
      defaultWorkspace: stored.defaultWorkspace ?? (git.isRepository ? 'worktree' : 'root'),
      baseBranch: stored.baseBranch ?? null,
      setupScript: stored.setupScript ?? null,
      copyFiles: stored.copyFiles ?? [],
      runScripts: stored.runScripts ?? null,
    };
  }

  async #project(row: Row): Promise<Project> {
    const exists = existsSync(row.path);
    return {
      id: row.id,
      name: row.name,
      path: row.path,
      pinned: row.pinned === 1,
      order: row.sort,
      createdAt: row.created_at,
      lastOpenedAt: row.last_opened_at,
      exists,
      git: this.#git(row),
      settings: this.#settings(row),
      detectedScripts: exists ? await this.#detectScripts(row.path) : [],
    };
  }

  async list(): Promise<Project[]> {
    return Promise.all(this.#rows().map((row) => this.#project(row)));
  }

  async get(id: string): Promise<Project> {
    return this.#project(this.#row(id));
  }

  /** The project a folder belongs to (the project folder itself or inside it). */
  async byFolder(folder: string): Promise<Project | null> {
    const rows = this.#rows().filter((row) => isInside(row.path, folder));
    rows.sort((a, b) => b.path.length - a.path.length);
    return rows[0] ? this.#project(rows[0]) : null;
  }

  async add(rawPath: string, name: string | null): Promise<Project> {
    if (!isAbsolute(rawPath))
      throw new RpcError('projects.invalid_folder', 'The folder must be an absolute path');
    const path = resolve(normalize(rawPath));
    let isDirectory = false;
    try {
      isDirectory = statSync(path).isDirectory();
    } catch {
      isDirectory = false;
    }
    if (!isDirectory)
      throw new RpcError('projects.invalid_folder', 'The folder does not exist', { path });
    const existing = this.#options.db
      .prepare('SELECT id FROM projects_projects WHERE path_key = ?')
      .get(pathKey(path)) as { id: string } | undefined;
    if (existing)
      throw new RpcError('projects.exists', 'This folder is already a project', {
        id: existing.id,
      });
    const id = randomUUID();
    const sort =
      ((
        this.#options.db.prepare('SELECT MAX(sort) AS m FROM projects_projects').get() as {
          m: number | null;
        }
      ).m ?? -1) + 1;
    this.#options.db
      .prepare(
        `INSERT INTO projects_projects (id, path, path_key, name, sort, pinned, created_at, last_opened_at, settings, git)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?, '{}', NULL)`,
      )
      .run(
        id,
        path,
        pathKey(path),
        cleanName(name) ?? basename(path) ?? path,
        sort,
        Date.now(),
        Date.now(),
      );
    // The row is there at once; its git facts follow (`changed` again), however big the folder.
    const project = await this.#changed(id);
    this.#detectLater(id, path);
    return project;
  }

  /**
   * Reads a project's git facts in the background. Until then its `git` says
   * no repository, with `detectedAt` 0: not read yet.
   */
  #detectLater(id: string, path: string): Promise<void> {
    const running = this.#detecting.get(id);
    if (running !== undefined) return running;
    const started = performance.now();
    const work = this.#detect(path)
      .then(async (git) => {
        const updated = this.#options.db
          .prepare('UPDATE projects_projects SET git = ? WHERE id = ?')
          .run(JSON.stringify(git), id);
        this.#options.log.info('project detected', {
          ms: Math.round(performance.now() - started),
          repository: git.isRepository,
        });
        if (Number(updated.changes) > 0) await this.#changed(id);
      })
      .catch((error: unknown) => {
        this.#options.log.warn('project not detected', { id, error });
      })
      .finally(() => {
        if (this.#detecting.get(id) === work) this.#detecting.delete(id);
      });
    this.#detecting.set(id, work);
    return work;
  }

  /** Resolves once the project's git facts were read (at once when they were). */
  whenDetected(id: string): Promise<void> {
    const running = this.#detecting.get(id);
    if (running !== undefined) return running;
    const row = this.#options.db
      .prepare('SELECT path, git FROM projects_projects WHERE id = ?')
      .get(id) as { path: string; git: string | null } | undefined;
    // Never read: added just before the app stopped.
    if (row !== undefined && row.git === null && existsSync(row.path)) {
      return this.#detectLater(id, row.path);
    }
    return Promise.resolve();
  }

  /** Hears every project the person removes. Returns the way to stop hearing. */
  onRemoved(listener: (id: string) => void): () => void {
    this.#removed.add(listener);
    return () => this.#removed.delete(listener);
  }

  async rename(id: string, name: string): Promise<Project> {
    this.#row(id);
    const clean = cleanName(name);
    if (clean === null) throw new RpcError('invalid_params', 'The name cannot be empty');
    this.#options.db.prepare('UPDATE projects_projects SET name = ? WHERE id = ?').run(clean, id);
    return this.#changed(id);
  }

  remove(id: string): void {
    this.#row(id);
    this.#options.db.prepare('DELETE FROM projects_projects WHERE id = ?').run(id);
    this.#options.emit('removed', { id });
    for (const listener of this.#removed) {
      try {
        listener(id);
      } catch (error) {
        this.#options.log.warn('a listener of removed projects failed', { error });
      }
    }
  }

  async reorder(ids: readonly string[]): Promise<Project[]> {
    const rows = this.#rows();
    const known = new Set(rows.map((row) => row.id));
    if (
      ids.length !== known.size ||
      new Set(ids).size !== ids.length ||
      ids.some((id) => !known.has(id))
    ) {
      throw new RpcError('invalid_params', 'The order must list every project once');
    }
    const update = this.#options.db.prepare('UPDATE projects_projects SET sort = ? WHERE id = ?');
    this.#options.db.exec('BEGIN IMMEDIATE');
    try {
      for (const [index, id] of ids.entries()) update.run(index, id);
      this.#options.db.exec('COMMIT');
    } catch (error) {
      this.#options.db.exec('ROLLBACK');
      throw error;
    }
    const projects = await this.list();
    for (const project of projects) this.#options.emit('changed', project);
    return projects;
  }

  async pin(id: string, pinned: boolean): Promise<Project> {
    this.#row(id);
    this.#options.db
      .prepare('UPDATE projects_projects SET pinned = ? WHERE id = ?')
      .run(pinned ? 1 : 0, id);
    return this.#changed(id);
  }

  async touch(id: string): Promise<Project> {
    this.#row(id);
    this.#options.db
      .prepare('UPDATE projects_projects SET last_opened_at = ? WHERE id = ?')
      .run(Date.now(), id);
    return this.#changed(id);
  }

  async refresh(id: string): Promise<Project> {
    const row = this.#row(id);
    this.#scripts.delete(row.path);
    const git = existsSync(row.path) ? await this.#detect(row.path) : this.#git(row);
    this.#options.db
      .prepare('UPDATE projects_projects SET git = ? WHERE id = ?')
      .run(JSON.stringify(git), id);
    return this.#changed(id);
  }

  /** Re-detects every project in the background (at startup). */
  async refreshAll(): Promise<void> {
    for (const row of this.#rows()) {
      if (!existsSync(row.path)) continue;
      try {
        const git = await this.#detect(row.path);
        const before = this.#git(row);
        const { detectedAt: _a, ...left } = before;
        const { detectedAt: _b, ...right } = git;
        if (JSON.stringify(left) === JSON.stringify(right)) continue;
        this.#options.db
          .prepare('UPDATE projects_projects SET git = ? WHERE id = ?')
          .run(JSON.stringify(git), row.id);
        await this.#changed(row.id);
      } catch (error) {
        this.#options.log.debug('project refresh failed', { id: row.id, error });
      }
    }
  }

  async updateSettings(id: string, patch: Partial<ProjectSettings>): Promise<Project> {
    const row = this.#row(id);
    const current = this.#settings(row);
    const next: ProjectSettings = { ...current, ...patch };
    this.#options.db
      .prepare('UPDATE projects_projects SET settings = ? WHERE id = ?')
      .run(JSON.stringify(next), id);
    return this.#changed(id);
  }

  async #changed(id: string): Promise<Project> {
    const project = await this.get(id);
    this.#options.emit('changed', project);
    return project;
  }

  async #detect(path: string): Promise<ProjectGit> {
    const info = await this.#options.inspect(path).catch(() => null);
    if (info === null || !info.isRepository) return { ...NO_GIT, detectedAt: Date.now() };
    return {
      isRepository: true,
      root: info.root,
      isSubfolder: info.isSubfolder,
      defaultBranch: info.defaultBranch,
      remotes: info.remotes,
      repo: info.repo,
      detectedAt: Date.now(),
    };
  }

  async #detectScripts(path: string): Promise<RunScript[]> {
    const cached = this.#scripts.get(path);
    if (cached && Date.now() - cached.at < 10_000) return cached.scripts;
    const scripts = await detectRunScripts(path);
    this.#scripts.set(path, { at: Date.now(), scripts });
    return scripts;
  }
}

function cleanName(name: string | null): string | null {
  if (name === null) return null;
  const clean = name.replace(/\s+/g, ' ').trim();
  return clean === '' ? null : clean.slice(0, 120);
}

/** Scripts from `package.json`, as commands for the folder's package manager. */
export async function detectRunScripts(folder: string): Promise<RunScript[]> {
  let manifest: { scripts?: unknown; packageManager?: unknown };
  try {
    const text = await readFile(join(folder, 'package.json'), 'utf8');
    if (text.length > 1024 * 1024) return [];
    manifest = JSON.parse(text) as typeof manifest;
  } catch {
    return [];
  }
  if (typeof manifest.scripts !== 'object' || manifest.scripts === null) return [];
  const manager = packageManager(folder, manifest.packageManager);
  return Object.entries(manifest.scripts as Record<string, unknown>)
    .filter(([name, command]) => typeof command === 'string' && /^[\w:.@/-]{1,100}$/.test(name))
    .slice(0, 100)
    .map(([name]) => ({
      name,
      command: manager === 'yarn' ? `yarn ${name}` : `${manager} run ${name}`,
    }));
}

function packageManager(folder: string, declared: unknown): 'pnpm' | 'yarn' | 'bun' | 'npm' {
  if (typeof declared === 'string') {
    const name = declared.split('@')[0];
    if (name === 'pnpm' || name === 'yarn' || name === 'bun' || name === 'npm') return name;
  }
  if (existsSync(join(folder, 'pnpm-lock.yaml'))) return 'pnpm';
  if (existsSync(join(folder, 'yarn.lock'))) return 'yarn';
  if (existsSync(join(folder, 'bun.lock')) || existsSync(join(folder, 'bun.lockb'))) return 'bun';
  return 'npm';
}
