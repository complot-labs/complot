import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { arch, release, version } from 'node:os';
import { join } from 'node:path';
import {
  type GlobalGitIdentity,
  KNOWN_FOLDERS,
  type KnownFolder,
  type MachineInfo,
} from '../../shared/machine';
import { RpcError } from '../../shared/rpc/errors';
import type { GitRunner } from '../git/runner';
import { defineDomain } from '../kernel/domain';

const MAX_IDENTITY = 200;

/** The program that shows a folder, per platform. Only the app's own folders are ever passed to it. */
function fileManager(): string {
  if (process.platform === 'win32') return 'explorer.exe';
  return process.platform === 'darwin' ? 'open' : 'xdg-open';
}

function identityText(value: unknown, name: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length > MAX_IDENTITY || /[\0\r\n]/.test(value)) {
    throw new RpcError(
      'invalid_params',
      `${name} must be one line of at most ${MAX_IDENTITY} characters`,
    );
  }
  return value.trim();
}

export default defineDomain('machine', {
  setup(ctx) {
    const folders: Readonly<Record<KnownFolder, string>> = {
      data: ctx.dataDir,
      logs: join(ctx.dataDir, 'logs'),
      worktrees: join(ctx.dataDir, 'worktrees'),
    };
    const sqlite = String(
      (ctx.db.prepare('SELECT sqlite_version() AS v').get() as { v: unknown }).v,
    );
    const info: MachineInfo = {
      electron: process.versions.electron ?? '',
      chromium: process.versions.chrome ?? '',
      node: process.versions.node,
      sqlite,
      system: `${version()} ${release()}`.trim(),
      arch: arch(),
      dataDir: folders.data,
      logsDir: folders.logs,
      worktreesDir: folders.worktrees,
    };

    const gitService = ctx.service('git');
    const runner = async (): Promise<GitRunner | null> => {
      try {
        return await gitService.git();
      } catch {
        return null;
      }
    };
    // Global config has no repository: git runs in the data folder, which always exists.
    const read = async (git: GitRunner, key: string): Promise<string | null> => {
      const text = await git.text(ctx.dataDir, ['config', '--global', '--get', key], {
        okCodes: [0, 1],
      });
      const value = text.trim();
      return value === '' ? null : value;
    };
    const identity = async (): Promise<GlobalGitIdentity> => {
      const git = await runner();
      if (git === null) return { available: false, name: null, email: null };
      return {
        available: true,
        name: await read(git, 'user.name'),
        email: await read(git, 'user.email'),
      };
    };
    const write = async (git: GitRunner, key: string, value: string): Promise<void> => {
      if (value === '') {
        // 5: the entry was not there to remove.
        await git.run({
          cwd: ctx.dataDir,
          args: ['config', '--global', '--unset', key],
          okCodes: [0, 5],
        });
      } else {
        await git.run({ cwd: ctx.dataDir, args: ['config', '--global', key, value] });
      }
    };

    return {
      info: () => info,
      openFolder: (raw) => {
        const folder = (raw as { folder?: unknown } | null)?.folder;
        if (!KNOWN_FOLDERS.includes(folder as KnownFolder)) {
          throw new RpcError('invalid_params', 'folder must be one of the app’s own folders');
        }
        const path = folders[folder as KnownFolder];
        mkdirSync(path, { recursive: true });
        const child = spawn(fileManager(), [path], { detached: true, stdio: 'ignore' });
        child.on('error', (error) =>
          ctx.log.warn('could not open a folder', { error: String(error) }),
        );
        child.unref();
        return undefined;
      },
      gitIdentity: () => identity(),
      setGitIdentity: async (raw) => {
        const params = (raw ?? {}) as { name?: unknown; email?: unknown };
        const name = identityText(params.name, 'name');
        const email = identityText(params.email, 'email');
        const git = await runner();
        if (git === null) throw new RpcError('git.not_found', 'Git is not installed');
        if (name !== undefined) await write(git, 'user.name', name);
        if (email !== undefined) await write(git, 'user.email', email);
        const next = await identity();
        ctx.emit('gitIdentityChanged', next);
        return next;
      },
    };
  },
});
