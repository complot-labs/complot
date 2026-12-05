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

/** Every config entry that applies in this repository, read with one git call. */
export async function readConfig(git: GitRunner, root: string): Promise<Map<string, string[]>> {
  const output = await git.run({
    cwd: root,
    args: ['config', '--null', '--list'],
    okCodes: [0, 1],
    noOptionalLocks: true,
  });
  const config = new Map<string, string[]>();
  for (const entry of output.stdout.toString('utf8').split('\0')) {
    if (entry === '') continue;
    const newline = entry.indexOf('\n');
    // Section and variable names are case-insensitive; subsection names are not.
    const rawKey = newline < 0 ? entry : entry.slice(0, newline);
    const value = newline < 0 ? 'true' : entry.slice(newline + 1);
    const first = rawKey.indexOf('.');
    const last = rawKey.lastIndexOf('.');
    const key =
      first === last
        ? rawKey.toLowerCase()
        : `${rawKey.slice(0, first).toLowerCase()}${rawKey.slice(first, last)}${rawKey.slice(last).toLowerCase()}`;
    const list = config.get(key) ?? [];
    list.push(value);
    config.set(key, list);
  }
  return config;
}

/** The last value of a key (git's "last one wins"), `null` when unset or empty. */
function lastValue(config: Map<string, string[]>, key: string): string | null {
  const value = config.get(key)?.at(-1)?.trim() ?? '';
  return value === '' ? null : value;
}

export function remotesFrom(config: Map<string, string[]>): GitRemote[] {
  const byName = new Map<string, { fetchUrl: string | null; pushUrl: string | null }>();
  for (const [key, values] of config) {
    const match = /^remote\.(.+)\.(url|pushurl)$/.exec(key);
    if (!match) continue;
    const name = match[1] ?? '';
    const current = byName.get(name) ?? { fetchUrl: null, pushUrl: null };
    if (match[2] === 'url') current.fetchUrl ??= values[0] ?? null;
    else current.pushUrl ??= values[0] ?? null;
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

export async function readRemotes(git: GitRunner, root: string): Promise<GitRemote[]> {
  return remotesFrom(await readConfig(git, root));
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

/** The remote the app pushes to: the branch's push remote, the default push remote, the branch's remote, `origin`, the only one. */
export function primaryRemoteFrom(
  config: Map<string, string[]>,
  remotes: readonly GitRemote[],
  branch: string | null,
): string | null {
  if (remotes.length === 0) return null;
  const names = new Set(remotes.map((remote) => remote.name));
  const keys = [
    ...(branch === null ? [] : [`branch.${branch}.pushremote`]),
    'remote.pushdefault',
    ...(branch === null ? [] : [`branch.${branch}.remote`]),
  ];
  for (const key of keys) {
    const value = lastValue(config, key);
    if (value !== null && names.has(value)) return value;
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

const CONVENTIONAL = ['main', 'master', 'trunk', 'develop'];

/**
 * The repository's default branch: the remote's HEAD, then a conventional
 * name that exists (on the remote first), then `init.defaultBranch`. One git call.
 */
export async function defaultBranchFrom(
  git: GitRunner,
  root: string,
  remote: string | null,
  config: Map<string, string[]>,
): Promise<string | null> {
  const remoteHead = remote === null ? [] : [`refs/remotes/${remote}/HEAD`];
  const candidates = [
    ...remoteHead,
    ...(remote === null ? [] : CONVENTIONAL.map((name) => `refs/remotes/${remote}/${name}`)),
    ...CONVENTIONAL.map((name) => `refs/heads/${name}`),
  ];
  const text = await git.text(
    root,
    ['for-each-ref', '--format=%(refname)%00%(symref)', ...candidates],
    {
      noOptionalLocks: true,
    },
  );
  const found = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    if (line === '') continue;
    const [ref = '', target = ''] = line.split('\0');
    found.set(ref, target);
  }
  if (remote !== null) {
    const target = found.get(`refs/remotes/${remote}/HEAD`) ?? '';
    const prefix = `refs/remotes/${remote}/`;
    if (target.startsWith(prefix)) return target.slice(prefix.length);
    for (const name of CONVENTIONAL) if (found.has(`${prefix}${name}`)) return name;
  }
  for (const name of CONVENTIONAL) if (found.has(`refs/heads/${name}`)) return name;
  return lastValue(config, 'init.defaultbranch');
}

export async function inspectRepo(
  git: GitRunner,
  folder: string,
  known: RepoPaths | null = null,
): Promise<RepoInfo> {
  const paths = known ?? (await repoPaths(git, folder));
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
  const isWorktree = !samePath(paths.gitDir, paths.commonDir);
  const [config, branch, mainRoot] = await Promise.all([
    readConfig(git, paths.root),
    currentBranch(git, paths.root),
    isWorktree ? mainWorktreeRoot(git, paths) : Promise.resolve(paths.root),
  ]);
  const remotes = remotesFrom(config);
  const primary = primaryRemoteFrom(config, remotes, branch);
  return {
    folder,
    isRepository: true,
    root: paths.root,
    isSubfolder: !samePath(paths.root, folder),
    isWorktree,
    mainRoot,
    defaultBranch: await defaultBranchFrom(git, paths.root, primary, config),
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
