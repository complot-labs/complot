import type { GlobalGitIdentity } from '../../shared/machine';
import { RpcError } from '../../shared/rpc/errors';
import type { GitRunner } from '../git/runner';

/**
 * The name and email of the global Git config: read, and written one entry at
 * a time. Git itself decides which file that is (`GIT_CONFIG_GLOBAL` when it
 * is set, as every test and scripted run sets it).
 */

const MAX_IDENTITY = 200;

/** One line of text, or nothing. Anything else is refused. */
export function identityText(value: unknown, name: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length > MAX_IDENTITY || /[\0\r\n]/.test(value)) {
    throw new RpcError(
      'invalid_params',
      `${name} must be one line of at most ${MAX_IDENTITY} characters`,
    );
  }
  return value.trim();
}

async function read(git: GitRunner, cwd: string, key: string): Promise<string | null> {
  // 1: the entry is not set.
  const text = await git.text(cwd, ['config', '--global', '--get', key], { okCodes: [0, 1] });
  const value = text.trim();
  return value === '' ? null : value;
}

async function write(git: GitRunner, cwd: string, key: string, value: string): Promise<void> {
  if (value === '') {
    // 5: the entry was not there to remove.
    await git.run({ cwd, args: ['config', '--global', '--unset', key], okCodes: [0, 5] });
  } else {
    await git.run({ cwd, args: ['config', '--global', key, value] });
  }
}

/** Global config has no repository: `cwd` is any folder that exists. */
export async function readIdentity(git: GitRunner, cwd: string): Promise<GlobalGitIdentity> {
  return {
    available: true,
    name: await read(git, cwd, 'user.name'),
    email: await read(git, cwd, 'user.email'),
  };
}

/** Writes the entries given; an empty text removes the entry. */
export async function writeIdentity(
  git: GitRunner,
  cwd: string,
  change: { readonly name?: string | undefined; readonly email?: string | undefined },
): Promise<void> {
  if (change.name !== undefined) await write(git, cwd, 'user.name', change.name);
  if (change.email !== undefined) await write(git, cwd, 'user.email', change.email);
}
