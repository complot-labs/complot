import { execFile } from 'node:child_process';
import { join } from 'node:path';
import type { GitInstallation } from '../../shared/git';
import { findExecutable } from './process';

/** The standard places Git for Windows installs to, after PATH. */
function standardFolders(env: NodeJS.ProcessEnv): string[] {
  if (process.platform !== 'win32') return ['/usr/bin', '/usr/local/bin', '/opt/homebrew/bin'];
  const folders: string[] = [];
  for (const base of [env.ProgramW6432, env.ProgramFiles, env['ProgramFiles(x86)']]) {
    if (base) folders.push(join(base, 'Git', 'cmd'));
  }
  if (env.LOCALAPPDATA) folders.push(join(env.LOCALAPPDATA, 'Programs', 'Git', 'cmd'));
  if (env.USERPROFILE)
    folders.push(join(env.USERPROFILE, 'scoop', 'apps', 'git', 'current', 'cmd'));
  return folders;
}

/** Finds `git` on PATH, then in the standard install folders, and reads its version. */
export async function locateGit(env: NodeJS.ProcessEnv = process.env): Promise<GitInstallation> {
  const names = process.platform === 'win32' ? ['git.exe'] : ['git'];
  const { path, searched } = findExecutable(names, standardFolders(env), env);
  if (path === null) return { found: false, path: null, version: null, searched };
  const version = await new Promise<string | null>((resolve) => {
    execFile(path, ['--version'], { windowsHide: true, timeout: 10_000 }, (error, stdout) => {
      if (error) {
        resolve(null);
        return;
      }
      const match = /git version (\S+)/.exec(String(stdout));
      resolve(match?.[1] ?? null);
    });
  });
  if (version === null) return { found: false, path, version: null, searched };
  return { found: true, path, version, searched: [] };
}
