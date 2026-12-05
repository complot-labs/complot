import { RpcError } from '../../shared/rpc/errors';
import { scrub } from './process';

/**
 * Turns a failed git run into a typed error. Git's messages are matched in
 * English (the runner asks for untranslated messages); anything unmatched
 * becomes `git.failed` with the (scrubbed, bounded) stderr.
 */

const RULES: readonly { readonly code: string; readonly test: RegExp; readonly message: string }[] =
  [
    {
      code: 'git.locked',
      test: /index\.lock'?: File exists|Unable to create '.*\.lock'|cannot lock ref .*: Unable to create|another git process seems to be running/i,
      message: 'Another git process is working in this repository',
    },
    {
      code: 'git.not_repository',
      test: /not a git repository|this operation must be run in a work tree/i,
      message: 'This folder is not inside a git repository',
    },
    {
      code: 'git.auth_failed',
      test: /Authentication failed|could not read (Username|Password)|terminal prompts disabled|Permission denied \(publickey|HTTP Basic: Access denied|returned error: 40[13]|Invalid username or (password|token)|cannot prompt because user interactivity has been disabled|Logon failed|denied to [^\s]+\.|Repository not found|unable to get password from user/i,
      message: 'The remote refused the credentials, or there were none',
    },
    {
      code: 'git.network',
      test: /Could not resolve host|Failed to connect to|Connection (timed out|refused|reset)|Operation timed out|Network is unreachable|unable to access .*: (SSL|schannel)|The remote end hung up unexpectedly/i,
      message: 'The remote could not be reached',
    },
    {
      code: 'git.push_rejected',
      test: /\[rejected\]|\[remote rejected\]|non-fast-forward|fetch first|Updates were rejected/i,
      message: 'The remote rejected the push because it has commits this branch does not have',
    },
    {
      code: 'git.diverged',
      test: /Not possible to fast-forward|Diverging branches can't be fast-forwarded|have diverged/i,
      message: 'The branch and its upstream have both moved; nothing was merged',
    },
    {
      code: 'git.identity_missing',
      test: /Please tell me who you are|empty ident name|unable to auto-detect email address|Author identity unknown/i,
      message: 'Git does not know your name and email yet',
    },
    {
      code: 'git.dirty',
      test: /would be overwritten by (checkout|merge|switch)|Please commit your changes or stash them/i,
      message: 'Switching would overwrite uncommitted changes',
    },
    {
      code: 'git.nothing_to_commit',
      test: /nothing to commit|nothing added to commit|no changes added to commit/i,
      message: 'There is nothing to commit',
    },
    {
      code: 'git.branch_checked_out',
      test: /is already (checked out|used by worktree) at|cannot delete branch .* (checked out|used by worktree) at/i,
      message: 'The branch is checked out in a working tree',
    },
    {
      code: 'git.branch_unmerged',
      test: /is not fully merged/i,
      message: 'The branch has commits that are not merged',
    },
    {
      code: 'git.branch_exists',
      test: /a branch named '[^']*' already exists|branch '[^']*' already exists/i,
      message: 'A branch with that name already exists',
    },
    {
      code: 'git.branch_not_found',
      test: /invalid reference|not a valid object name|branch '[^']*' not found|unknown revision|bad revision|Needed a single revision|couldn't find remote ref|invalid upstream/i,
      message: 'The branch or revision does not exist',
    },
    {
      code: 'git.conflicts',
      test: /unmerged files|you need to resolve your current index first|Committing is not possible because you have unmerged files/i,
      message: 'There are unresolved conflicts',
    },
  ];

export function classifyGitFailure(
  args: readonly string[],
  code: number,
  stderr: string,
  stdout: string,
): RpcError {
  const text = scrub(`${stderr}\n${stdout}`).trim();
  const command = args.find((arg) => !arg.startsWith('-') && !arg.includes('=')) ?? 'git';
  const tail = text.length > 4000 ? text.slice(-4000) : text;
  for (const rule of RULES) {
    if (rule.test.test(text)) {
      return new RpcError(rule.code as `git.${string}`, rule.message, {
        command,
        exitCode: code,
        stderr: tail,
      });
    }
  }
  const firstLine = tail.split('\n').find((line) => line.trim() !== '') ?? `exit code ${code}`;
  return new RpcError(
    'git.failed',
    `git ${command} failed: ${firstLine.replace(/^(fatal|error): /, '')}`,
    {
      command,
      exitCode: code,
      stderr: tail,
    },
  );
}
