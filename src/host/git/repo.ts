import { resolve } from 'node:path';
import type { GitRemote, RepoInfo } from '../../shared/git';
import { RpcError } from '../../shared/rpc/errors';
import { parseRemoteUrl } from '../hosting/remotes';
import type { GitRunner } from './runner';
import { samePath } from './validate';

/** Paths git reports for a working tree. All absolute, native separators. */
export interface RepoPaths {
  readonly root: string;
  readonly gitDir: string;
  readonly commonDir: string;
}

const NOT_REPO = /not a git repository|must be run in a work tree|not a working tree/i;

export async function repoPaths(git: GitRunner, folder: string): Promise<RepoPaths | null> {
  const output = await git.run({
    cwd: folder,
    args: [
      'rev-parse',
      '--path-format=absolute',
      '--show-toplevel',
      '--git-dir',
      '--git-common-dir',
    ],
    okCodes: [0, 128],
  });
  if (output.code !== 0) {
    if (NOT_REPO.test(output.stderr)) return null;
    throw new RpcError('git.failed', 'git could not read the repository', {
      stderr: output.stderr,
    });
  }
  const [root, gitDir, commonDir] = output.stdout.toString('utf8').split(/\r?\n/);
  if (!root || !gitDir || !commonDir) return null;
  return { root: resolve(root), gitDir: resolve(gitDir), commonDir: resolve(commonDir) };
}

export async function requirePaths(git: GitRunner, folder: string): Promise<RepoPaths> {
  const paths = await repoPaths(git, folder);
  if (paths === null) {
    throw new RpcError('git.not_repository', 'This folder is not inside a git repository', {
      folder,
    });
  }
  return paths;
}

export async function readRemotes(git: GitRunner, root: string): Promise<GitRemote[]> {
  const output = await git.run({
    cwd: root,
    args: ['config', '--null', '--get-regexp', '^remote\\..*\\.(url|pushurl)$'],
    okCodes: [0, 1],
  });
  const byName = new Map<string, { fetchUrl: string | null; pushUrl: string | null }>();
  for (const entry of output.stdout.toString('utf8').split('\0')) {
    if (entry === '') continue;
    const newline = entry.indexOf('\n');
    if (newline < 0) continue;
    const key = entry.slice(0, newline);
    const value = entry.slice(newline + 1);
    const match = /^remote\.(.+)\.(url|pushurl)$/i.exec(key);
    if (!match) continue;
    const name = match[1] ?? '';
    const current = byName.get(name) ?? { fetchUrl: null, pushUrl: null };
    if (match[2]?.toLowerCase() === 'url') current.fetchUrl ??= value;
    else current.pushUrl ??= value;
    byName.set(name, current);
  }
  const remotes: GitRemote[] = [];
  for (const [name, urls] of byName) {
    const fetchUrl = urls.fetchUrl ?? urls.pushUrl ?? '';
    const pushUrl = urls.pushUrl ?? fetchUrl;
    remotes.push({
      name,
      fetchUrl,
      pushUrl,
      repo: parseRemoteUrl(pushUrl) ?? parseRemoteUrl(fetchUrl),
    });
  }
  return remotes;
}

export async function currentBranch(git: GitRunner, root: string): Promise<string | null> {
  const output = await git.run({
    cwd: root,
    args: ['symbolic-ref', '--quiet', '--short', 'HEAD'],
    okCodes: [0, 1, 128],
  });
  const name = output.stdout.toString('utf8').trim();
  return output.code === 0 && name !== '' ? name : null;
}

export async function configValue(
  git: GitRunner,
  root: string,
  key: string,
): Promise<string | null> {
  const output = await git.run({ cwd: root, args: ['config', '--get', key], okCodes: [0, 1] });
  const value = output.stdout.toString('utf8').trim();
  return output.code === 0 && value !== '' ? value : null;
}

/** The remote the app pushes to: the branch's remote, then `origin`, then the only one. */
export async function primaryRemote(
  git: GitRunner,
  root: string,
  remotes: readonly GitRemote[],
  branch: string | null,
): Promise<string | null> {
  if (remotes.length === 0) return null;
  const names = new Set(remotes.map((remote) => remote.name));
  if (branch !== null) {
    for (const key of [
      `branch.${branch}.pushRemote`,
      'remote.pushDefault',
      `branch.${branch}.remote`,
    ]) {
      const value = await configValue(git, root, key);
      if (value !== null && names.has(value)) return value;
    }
  }
  if (names.has('origin')) return 'origin';
  return remotes[0]?.name ?? null;
}

/** Which of the given full ref names exist. */
export async function existingRefs(
  git: GitRunner,
  root: string,
  refs: readonly string[],
): Promise<Set<string>> {
  if (refs.length === 0) return new Set();
  const text = await git.text(root, ['for-each-ref', '--format=%(refname)', ...refs]);
  return new Set(text.split(/\r?\n/).filter((line) => line !== ''));
}

/**
 * The repository's default branch: the remote's HEAD, then a conventional
 * name that exists, then `init.defaultBranch`.
 */
export async function defaultBranch(
  git: GitRunner,
  root: string,
  remote: string | null,
): Promise<string | null> {
  if (remote !== null) {
    const output = await git.run({
      cwd: root,
      args: ['symbolic-ref', '--quiet', '--short', `refs/remotes/${remote}/HEAD`],
      okCodes: [0, 1, 128],
    });
    const value = output.stdout.toString('utf8').trim();
    if (output.code === 0 && value.startsWith(`${remote}/`)) return value.slice(remote.length + 1);
  }
  const conventional = ['main', 'master', 'trunk', 'develop'];
  const candidates = [
    ...(remote === null ? [] : conventional.map((name) => `refs/remotes/${remote}/${name}`)),
    ...conventional.map((name) => `refs/heads/${name}`),
  ];
  const found = await existingRefs(git, root, candidates);
  for (const name of conventional) {
    if (remote !== null && found.has(`refs/remotes/${remote}/${name}`)) return name;
  }
  for (const name of conventional) if (found.has(`refs/heads/${name}`)) return name;
  return configValue(git, root, 'init.defaultBranch');
}

export async function inspectRepo(git: GitRunner, folder: string): Promise<RepoInfo> {
  const paths = await repoPaths(git, folder);
  if (paths === null) {
    return {
      folder,
      isRepository: false,
      root: null,
      isSubfolder: false,
      isWorktree: false,
      mainRoot: null,
      defaultBranch: null,
      remotes: [],
      primaryRemote: null,
      repo: null,
    };
  }
  const [remotes, branch] = await Promise.all([
    readRemotes(git, paths.root),
    currentBranch(git, paths.root),
  ]);
  const primary = await primaryRemote(git, paths.root, remotes, branch);
  const isWorktree = !samePath(paths.gitDir, paths.commonDir);
  const mainRoot = isWorktree ? await mainWorktreeRoot(git, paths) : paths.root;
  return {
    folder,
    isRepository: true,
    root: paths.root,
    isSubfolder: !samePath(paths.root, folder),
    isWorktree,
    mainRoot,
    defaultBranch: await defaultBranch(git, paths.root, primary),
    remotes,
    primaryRemote: primary,
    repo: remotes.find((remote) => remote.name === primary)?.repo ?? null,
  };
}

async function mainWorktreeRoot(git: GitRunner, paths: RepoPaths): Promise<string | null> {
  const text = await git.text(paths.root, ['worktree', 'list', '--porcelain']);
  const first = /^worktree (.+)$/m.exec(text);
  return first?.[1] ? resolve(first[1]) : null;
}
