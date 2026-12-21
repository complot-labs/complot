import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { arch, hostname, release, version } from 'node:os';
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
import { identityText, readIdentity, writeIdentity } from './identity';

/** The program that shows a folder, per platform. Only the app's own folders are ever passed to it. */
function fileManager(): string {
  if (process.platform === 'win32') return 'explorer.exe';
  return process.platform === 'darwin' ? 'open' : 'xdg-open';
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
    // Read when Settings or a project asks: the computer's name alone can take a moment.
    const readInfo = (): MachineInfo => ({
      electron: process.versions.electron ?? '',
      chromium: process.versions.chrome ?? '',
      node: process.versions.node,
      sqlite,
      system: `${version()} ${release()}`.trim(),
      arch: arch(),
      computer: hostname(),
      dataDir: folders.data,
      logsDir: folders.logs,
      worktreesDir: folders.worktrees,
    });
    let info: MachineInfo | null = null;

    const gitService = ctx.service('git');
    const runner = async (): Promise<GitRunner | null> => {
      try {
        return await gitService.git();
      } catch {
        return null;
      }
    };
    // Global config has no repository: git runs in the data folder, which always exists.
    const identity = async (): Promise<GlobalGitIdentity> => {
      const git = await runner();
      return git === null
        ? { available: false, name: null, email: null }
        : readIdentity(git, ctx.dataDir);
    };

    return {
      info: () => {
        info ??= readInfo();
        return info;
      },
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
        await writeIdentity(git, ctx.dataDir, { name, email });
        const next = await identity();
        ctx.emit('gitIdentityChanged', next);
        return next;
      },
    };
  },
});
