import { copyFile, mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { dependenciesOf } from '../../node/dependencies';
import { missingInstall } from '../../shared/dependencies';
import type { CommitMessage, GitIdentity, HunkRef } from '../../shared/git';
import { RpcError } from '../../shared/rpc/errors';
import { extractHunkPatch } from './parse';
import { TailBuffer } from './process';
import { configValue } from './repo';
import type { GitRunner } from './runner';

const LITERAL = { GIT_LITERAL_PATHSPECS: '1' };

export async function readIdentity(git: GitRunner, root: string): Promise<GitIdentity> {
  const [name, email] = await Promise.all([
    configValue(git, root, 'user.name'),
    configValue(git, root, 'user.email'),
  ]);
  return {
    name: name ?? process.env.GIT_AUTHOR_NAME ?? null,
    email: email ?? process.env.GIT_AUTHOR_EMAIL ?? null,
  };
}

export async function requireIdentity(git: GitRunner, root: string): Promise<void> {
  const identity = await readIdentity(git, root);
  if (identity.name === null || identity.email === null) {
    throw new RpcError(
      'git.identity_missing',
      'Git does not know your name and email yet',
      identity,
    );
  }
}

export async function writeIdentity(
  git: GitRunner,
  root: string,
  name: string,
  email: string,
  scope: 'repository' | 'global',
): Promise<GitIdentity> {
  const where = scope === 'global' ? '--global' : '--local';
  await git.run({ cwd: root, args: ['config', where, 'user.name', name] });
  await git.run({ cwd: root, args: ['config', where, 'user.email', email] });
  return readIdentity(git, root);
}

/** The message as git stores it: subject, blank line, body. */
export function messageText(message: CommitMessage): string {
  const subject = message.subject.replace(/\s*\n\s*/g, ' ').trim();
  const body = message.body.trim();
  return body === '' ? `${subject}\n` : `${subject}\n\n${body}\n`;
}

export async function stagePaths(
  git: GitRunner,
  root: string,
  paths: readonly string[] | null,
): Promise<void> {
  if (paths === null) {
    await git.run({ cwd: root, args: ['add', '--all'] });
    return;
  }
  if (paths.length === 0) return;
  await git.run({
    cwd: root,
    args: ['add', '--all', '--pathspec-from-file=-', '--pathspec-file-nul'],
    input: paths.join('\0'),
    env: LITERAL,
  });
}

export async function unstagePaths(
  git: GitRunner,
  root: string,
  paths: readonly string[] | null,
  unborn: boolean,
): Promise<void> {
  if (unborn) {
    await git.run({
      cwd: root,
      args: [
        'rm',
        '--cached',
        '-r',
        '--quiet',
        '--ignore-unmatch',
        ...(paths === null ? ['--', '.'] : ['--pathspec-from-file=-', '--pathspec-file-nul']),
      ],
      input: paths === null ? undefined : paths.join('\0'),
      env: paths === null ? undefined : LITERAL,
    });
    return;
  }
  if (paths === null) {
    await git.run({ cwd: root, args: ['reset', '--quiet'] });
    return;
  }
  if (paths.length === 0) return;
  await git.run({
    cwd: root,
    args: ['restore', '--staged', '--pathspec-from-file=-', '--pathspec-file-nul'],
    input: paths.join('\0'),
    env: LITERAL,
  });
}

/** The patch a hunk ref was taken from, regenerated now. */
async function hunkSource(
  git: GitRunner,
  root: string,
  hunk: HunkRef,
  source: 'unstaged' | 'staged' | 'uncommitted',
): Promise<string> {
  const args =
    source === 'staged'
      ? ['diff', '--cached']
      : source === 'uncommitted'
        ? ['diff', 'HEAD']
        : ['diff'];
  const text = await git.text(
    root,
    [
      ...args,
      '--no-ext-diff',
      '--no-color',
      '--src-prefix=a/',
      '--dst-prefix=b/',
      '--no-relative',
      '-U3',
      '--',
      hunk.path,
    ],
    { env: LITERAL },
  );
  const patch = extractHunkPatch(text, hunk.header);
  if (patch === null) {
    throw new RpcError(
      'git.stale_hunk',
      'The change moved since it was shown; refresh and try again',
      {
        path: hunk.path,
      },
    );
  }
  return patch;
}

export async function stageHunk(git: GitRunner, root: string, hunk: HunkRef): Promise<void> {
  const patch = await hunkSource(git, root, hunk, 'unstaged');
  await applyPatch(git, root, patch, ['--cached']);
}

export async function unstageHunk(git: GitRunner, root: string, hunk: HunkRef): Promise<void> {
  const patch = await hunkSource(git, root, hunk, 'staged');
  await applyPatch(git, root, patch, ['--cached', '--reverse']);
}

/** Reverts one hunk of the working tree (shown against HEAD or the index). */
export async function discardHunk(git: GitRunner, root: string, hunk: HunkRef): Promise<void> {
  let patch: string;
  try {
    patch = await hunkSource(git, root, hunk, 'unstaged');
  } catch {
    patch = await hunkSource(git, root, hunk, 'uncommitted');
  }
  await applyPatch(git, root, patch, ['--reverse']);
}

async function applyPatch(
  git: GitRunner,
  root: string,
  patch: string,
  flags: readonly string[],
): Promise<void> {
  const output = await git.run({
    cwd: root,
    args: ['apply', ...flags, '--whitespace=nowarn', '--recount', '-'],
    input: patch,
    okCodes: [0, 1],
  });
  if (output.code !== 0) {
    throw new RpcError('git.stale_hunk', 'The change no longer applies; refresh and try again', {
      stderr: output.stderr.slice(-2000),
    });
  }
}

export interface CommitRun {
  readonly sha: string;
  readonly subject: string;
  readonly output: string;
}

/**
 * A hook that refused, with what it printed. Hooks run at the top of the repository; a copy of a
 * project has none of its packages there (git ignores them), and a hook that calls one of them
 * fails however good the work is: `install` then says what would put them there.
 */
export async function hookFailed(
  root: string,
  what: 'commit' | 'push',
  output: string,
): Promise<RpcError> {
  const install = missingInstall(root, await dependenciesOf(root));
  return new RpcError('git.hook_failed', `A git hook stopped the ${what}`, {
    what,
    output,
    ...(install === null ? {} : { install }),
  });
}

/**
 * Commits. With `paths`, only those paths go into the commit (they are staged
 * first, so new files count); other staged changes stay staged. Hook output
 * streams through `onOutput`. A hook that refuses becomes `git.hook_failed`.
 */
export async function commit(
  git: GitRunner,
  root: string,
  message: CommitMessage,
  paths: readonly string[] | null,
  amend: boolean,
  options: { signal?: AbortSignal; onOutput?: (stream: 'stdout' | 'stderr', text: string) => void },
): Promise<CommitRun> {
  if (message.subject.trim() === '') {
    throw new RpcError('invalid_params', 'The commit message needs a subject');
  }
  await requireIdentity(git, root);
  await stagePaths(git, root, paths);
  const tail = new TailBuffer(16_000);
  const args = ['commit', '--file=-', '--cleanup=strip', ...(amend ? ['--amend'] : [])];
  try {
    if (paths === null) {
      await git.run({
        cwd: root,
        args,
        input: messageText(message),
        signal: options.signal,
        timeoutMs: 10 * 60_000,
        onOutput: (stream, text) => {
          tail.push(text);
          options.onOutput?.(stream, text);
        },
      });
    } else {
      if (paths.length === 0 && !amend)
        throw new RpcError('git.nothing_to_commit', 'There is nothing to commit');
      await git.run({
        cwd: root,
        args: [...args, '--only', '--', ...paths],
        input: messageText(message),
        env: LITERAL,
        signal: options.signal,
        timeoutMs: 10 * 60_000,
        onOutput: (stream, text) => {
          tail.push(text);
          options.onOutput?.(stream, text);
        },
      });
    }
  } catch (error) {
    if (error instanceof RpcError && error.code === 'git.failed') {
      const stderr = String((error.data as { stderr?: string } | undefined)?.stderr ?? '');
      if (/gpg failed|failed to sign|cannot run gpg|ssh-keygen|signing failed/i.test(stderr)) {
        throw new RpcError('git.failed', 'Signing the commit failed', {
          stderr: stderr.slice(-2000),
        });
      }
      throw await hookFailed(root, 'commit', tail.text || stderr);
    }
    throw error;
  }
  const head = (await git.text(root, ['log', '-1', '--format=%H%x1f%s'])).trim();
  const [sha = '', subject = ''] = head.split('\x1f');
  return { sha, subject, output: tail.text };
}

/**
 * Discards working-tree changes of whole files: each file's current content
 * goes to `trash` first, then tracked files come back as they are in HEAD and
 * new files leave the index. Returns the backup folder when `trash` used one.
 */
export async function discardFiles(
  git: GitRunner,
  root: string,
  paths: readonly string[],
  unborn: boolean,
  trash: (absolutePaths: readonly string[]) => Promise<string | null>,
): Promise<string | null> {
  if (paths.length === 0) return null;
  const tracked = new Set(
    unborn
      ? []
      : await git.nulFields(
          root,
          ['ls-tree', '-r', '-z', '--name-only', '--full-tree', 'HEAD', '--', ...paths],
          {
            env: LITERAL,
          },
        ),
  );
  const backup = await trash(paths.map((path) => join(root, path)));
  const inHead = paths.filter((path) => tracked.has(path));
  const notInHead = paths.filter((path) => !tracked.has(path));
  if (inHead.length > 0) {
    await git.run({
      cwd: root,
      args: [
        'restore',
        '--source=HEAD',
        '--staged',
        '--worktree',
        '--pathspec-from-file=-',
        '--pathspec-file-nul',
      ],
      input: inHead.join('\0'),
      env: LITERAL,
    });
  }
  if (notInHead.length > 0) {
    await git.run({
      cwd: root,
      args: [
        'rm',
        '--cached',
        '--quiet',
        '--ignore-unmatch',
        '-r',
        '--pathspec-from-file=-',
        '--pathspec-file-nul',
      ],
      input: notInHead.join('\0'),
      env: LITERAL,
    });
  }
  return backup;
}

/** Keeps a copy of files under `<backupDir>` before they are discarded (used when no recycle bin). */
export async function backupFiles(
  root: string,
  absolutePaths: readonly string[],
  backupDir: string,
): Promise<void> {
  for (const file of absolutePaths) {
    const relative = file.slice(root.length).replace(/^[\\/]+/, '');
    const target = join(backupDir, relative);
    try {
      await mkdir(dirname(target), { recursive: true });
      await copyFile(file, target);
      await rm(file, { force: true });
    } catch {
      // Missing files (already deleted changes) have nothing to keep.
    }
  }
}
