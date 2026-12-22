import { dependenciesOf } from '../../node/dependencies';
import { installOf, type MissingInstall, missingInstall } from '../../shared/dependencies';
import type { ShipOptions, ShipPlan, ShipResult } from '../../shared/git';
import type {
  PullRequestDetail,
  PullRequestLink,
  RepoRef,
  ReviewComment,
} from '../../shared/hosting';
import type { Language } from '../../shared/i18n';
import { RpcError } from '../../shared/rpc/errors';
import type { SessionControl, Thread } from '../../shared/sessions';
import {
  type ToolCallContext,
  type ToolDefinition,
  ToolError,
  type ToolResult,
  type ToolsetDefinition,
} from '../tools/types';
import { shipStrings } from './strings';

/**
 * The pull request tools a coding tool gets in a Code thread: read the pull
 * request linked to the thread, open one for the thread's branch, reply to a
 * review comment. Reading never asks. Opening and replying act on a remote
 * service in the person's name, so they follow the thread's access mode: they
 * ask in the thread unless the person chose a mode that no longer asks, or
 * already allowed it for this thread.
 *
 * Results are written for the model, in English, and bounded.
 */

export const PULL_REQUEST_TOOLSET = 'pull-request';

/** How much of what a hook printed goes back to the model: its end, where it says why. */
const HOOK_OUTPUT = 2000;

export interface ToolsHosting {
  links(threadId: string | null): readonly PullRequestLink[];
  link(threadId: string, repo: RepoRef, number: number): PullRequestLink;
  pullRequest(repo: RepoRef, number: number): Promise<PullRequestDetail>;
  reply(repo: RepoRef, number: number, commentId: number, body: string): Promise<ReviewComment>;
}

export interface ToolsGit {
  nextStep(folder: string): Promise<ShipPlan>;
  ship(folder: string, plan: ShipPlan, options: ShipOptions): Promise<ShipResult>;
}

export interface ToolsSessions {
  thread(params: { id: string }): Thread | null;
  controls(params: {
    providerId: string;
    values: Readonly<Record<string, string>>;
  }): Promise<readonly SessionControl[]>;
}

export interface PullRequestToolsOptions {
  readonly hosting: ToolsHosting;
  readonly git: ToolsGit;
  readonly sessions: ToolsSessions;
  readonly language: () => Language;
}

type Options = Record<string, never>;
type Context = ToolCallContext<Options>;

/** A thread whose access mode no longer asks the person: the tools do not ask either. */
export async function threadAllowsAll(sessions: ToolsSessions, thread: Thread): Promise<boolean> {
  try {
    const controls = await sessions.controls({
      providerId: thread.providerId,
      values: thread.controls,
    });
    return controls.some(
      (control) =>
        control.role === 'access' &&
        control.options.find((option) => option.id === control.value)?.risk === 'unrestricted',
    );
  } catch {
    return false;
  }
}

export function pullRequestToolset(o: PullRequestToolsOptions): ToolsetDefinition<Options> {
  /** Grants whose person said "allow in this thread". */
  const allowed = new Set<string>();

  const threadOf = (context: Context): Thread => {
    const id = context.grant.threadId;
    const thread = id === null ? null : o.sessions.thread({ id });
    if (thread === null) throw new ToolError('This session is not attached to a thread.');
    return thread;
  };

  const linked = (threadId: string): PullRequestLink | null => {
    const links = o.hosting.links(threadId);
    return links.find((link) => link.state === 'watching') ?? links.at(-1) ?? null;
  };

  const approve = async (
    context: Context,
    thread: Thread,
    title: string,
    detail: string,
    repo: RepoRef,
  ): Promise<void> => {
    if (allowed.has(context.grant.id)) return;
    if (await threadAllowsAll(o.sessions, thread)) return;
    if (context.requestApproval === null) {
      throw new ToolError('The person has to allow this, and nobody can be asked right now.', {
        denied: true,
      });
    }
    const decision = await context.requestApproval(
      { title, detail, origin: `https://github.com/${repo.owner}/${repo.name}` },
      context.signal,
    );
    if (decision === 'deny') throw new ToolError('The person declined.', { denied: true });
    if (decision === 'allowForSite') allowed.add(context.grant.id);
  };

  const read: ToolDefinition<Options> = {
    name: 'read',
    description:
      'Read the pull request linked to this thread: its state, whether it can be merged, every check with its result, reviews, and review comments with the ids to reply to. Call it before fixing a failing check or answering a review, and after pushing to see the new state.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: true },
    run: async (_input, context) => {
      const thread = threadOf(context);
      const link = linked(thread.id);
      if (link === null) {
        return 'No pull request is linked to this thread yet. Use the open tool once the branch has commits.';
      }
      const detail = await o.hosting.pullRequest(link.repo, link.number).catch(fail);
      return { content: [{ type: 'text', text: describe(detail) }], target: `#${detail.number}` };
    },
  };

  const open: ToolDefinition<Options> = {
    name: 'open',
    description:
      "Open a pull request for this thread's branch against its base branch. Commit your work first; the branch is pushed if it is not on the remote yet. If the branch already has an open pull request, that one is returned. Write a title that says what changes and a body that says why.",
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'One line: what the change does.', maxLength: 300 },
        body: {
          type: 'string',
          description: 'Markdown: why, what changed, how it was checked.',
          maxLength: 60_000,
        },
        draft: { type: 'boolean', description: 'Open it as a draft.' },
      },
      required: ['title', 'body'],
      additionalProperties: false,
    },
    annotations: { openWorldHint: true },
    run: async (input, context) => {
      const thread = threadOf(context);
      const title = String(input.title ?? '').trim();
      const body = String(input.body ?? '');
      if (title === '') throw new ToolError('The pull request needs a title.');
      const plan = await o.git.nextStep(thread.cwd).catch(fail);
      const { facts } = plan;
      const existing = facts.pullRequest;
      if (existing !== null && existing.state === 'open') {
        if (linked(thread.id)?.number !== existing.number) {
          o.hosting.link(thread.id, existing.repo, existing.number);
        }
        return {
          content: [
            {
              type: 'text',
              text: `This branch already has an open pull request: #${existing.number} ${existing.title}\n${existing.url}`,
            },
          ],
          target: `#${existing.number}`,
        };
      }
      if (facts.repo === null) {
        throw new ToolError(
          'This repository has no remote on GitHub, so no pull request can be opened.',
        );
      }
      if (plan.reason === 'brought') {
        throw new ToolError(
          `This thread has no changes of its own yet. The ${facts.changes.files} uncommitted files came with its copy of the project, and the project folder still has them: commit them here only if the person asks for that.`,
        );
      }
      if (facts.changes.files > 0) {
        const root = facts.root ?? thread.cwd;
        const install = missingInstall(root, await dependenciesOf(root));
        throw new ToolError(
          [
            `There are ${facts.changes.files} uncommitted files. Commit them first, then open the pull request.`,
            ...(install === null
              ? []
              : [`If a commit hook fails: ${withoutPackages(install)} Then commit again.`]),
          ].join(' '),
        );
      }
      if (facts.onDefault || facts.branch === null) {
        throw new ToolError(
          'A pull request needs a branch other than the default one. Create a branch for this work first.',
        );
      }
      if (plan.action !== 'pushOpen' && plan.action !== 'open') {
        throw new ToolError(`There is nothing to propose from this branch yet (${plan.reason}).`);
      }
      if (!facts.connected) {
        throw new ToolError(
          'GitHub is not connected in the app. Ask the person to connect it from the git button in the thread header.',
        );
      }
      const s = shipStrings[o.language()];
      await approve(context, thread, s.askOpen(facts.branch), `${title}\n\n${body}`, facts.repo);
      const result = await o.git
        .ship(thread.cwd, plan, {
          operationId: null,
          threadId: thread.id,
          newBranch: null,
          branchName: null,
          commitMessage: null,
          pullRequest: { title, body },
          draft: typeof input.draft === 'boolean' ? input.draft : null,
          paths: null,
        })
        .catch(fail);
      if (!result.ok || result.pullRequest === null) {
        throw new ToolError(`The pull request was not opened: ${whyNot(result.error)}`);
      }
      const pr = result.pullRequest;
      return {
        content: [
          {
            type: 'text',
            text: `Opened pull request #${pr.number}${pr.draft ? ' (draft)' : ''}: ${pr.title}\n${pr.url}`,
          },
        ],
        target: `#${pr.number}`,
      };
    },
  };

  const reply: ToolDefinition<Options> = {
    name: 'reply',
    description:
      'Reply to a review comment on the pull request linked to this thread. Use the comment id shown by the read tool. Say what you changed, or why you did not.',
    inputSchema: {
      type: 'object',
      properties: {
        comment_id: {
          type: 'integer',
          description: 'The id of the review comment to answer.',
          minimum: 1,
        },
        body: { type: 'string', description: 'The reply, in Markdown.', maxLength: 60_000 },
      },
      required: ['comment_id', 'body'],
      additionalProperties: false,
    },
    annotations: { openWorldHint: true },
    run: async (input, context) => {
      const thread = threadOf(context);
      const link = linked(thread.id);
      if (link === null) throw new ToolError('No pull request is linked to this thread.');
      const commentId = Number(input.comment_id);
      const body = String(input.body ?? '').trim();
      if (!Number.isSafeInteger(commentId) || commentId < 1) {
        throw new ToolError('comment_id must be the id of a review comment.');
      }
      if (body === '') throw new ToolError('The reply is empty.');
      const s = shipStrings[o.language()];
      await approve(context, thread, s.askReply(link.number), body, link.repo);
      const comment = await o.hosting.reply(link.repo, link.number, commentId, body).catch(fail);
      return {
        content: [{ type: 'text', text: `Replied: ${comment.url}` }],
        target: `#${link.number}`,
      } satisfies ToolResult;
    },
  };

  return {
    id: PULL_REQUEST_TOOLSET,
    instructions:
      'Tools for the pull request of this thread. Read it to see failing checks and review comments before acting on them. Opening a pull request and replying to a comment act in the person’s name and may ask them first.',
    parseOptions: () => ({}),
    tools: [read, open, reply],
    onRevoke: (grant) => {
      allowed.delete(grant.id);
    },
  };
}

/** Why a hook that calls the project's own packages fails here, and the command that solves it. */
const withoutPackages = ({ folder, command }: MissingInstall): string =>
  `the project's dependencies are not installed in this folder (its copy of the project comes without them). Run \`${command}\` in ${folder}.`;

/** Why a run stopped, in words the model can act on: a hook's refusal says what it printed. */
function whyNot(error: ShipResult['error']): string {
  if (error === null) return 'unknown error';
  if (error.code !== 'git.hook_failed') return error.message;
  const install = installOf(error.data);
  if (install !== null) return `${error.message}: ${withoutPackages(install)} Then try again.`;
  const { output } = (error.data ?? {}) as { output?: unknown };
  return typeof output === 'string' && output.trim() !== ''
    ? `${error.message}:\n${output.trim().slice(-HOOK_OUTPUT)}`
    : error.message;
}

/** Turns a domain error into words the model can act on. */
function fail(error: unknown): never {
  if (error instanceof ToolError) throw error;
  if (error instanceof RpcError) {
    if (error.code === 'hosting.not_connected' || error.code === 'hosting.auth_failed') {
      throw new ToolError(
        'GitHub is not connected in the app. Ask the person to connect it from the git button in the thread header.',
      );
    }
    throw new ToolError(`${error.message} (${error.code})`);
  }
  throw new ToolError(error instanceof Error ? error.message : String(error));
}

function clip(text: string, max: number): string {
  const clean = text.trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

/** A pull request as text for the model: state first, then what needs action. */
export function describe(pr: PullRequestDetail): string {
  const lines: string[] = [];
  const state = pr.state === 'open' && pr.draft ? 'open (draft)' : pr.state;
  lines.push(`Pull request #${pr.number}: ${pr.title}`);
  lines.push(`State: ${state} · ${pr.baseBranch} ← ${pr.headBranch} · ${pr.url}`);
  if (pr.state === 'open') {
    lines.push(
      pr.blockedReason === null
        ? 'Mergeable: yes'
        : `Mergeable: no (${pr.blockedReason})${pr.mergeableState ? `, state "${pr.mergeableState}"` : ''}`,
    );
    if (pr.reviewDecision !== null) lines.push(`Review decision: ${pr.reviewDecision}`);
  }
  const { checks } = pr;
  lines.push(
    checks.total === 0
      ? 'Checks: none'
      : `Checks: ${checks.passed} passed, ${checks.failed} failed, ${checks.pending} pending`,
  );
  for (const run of pr.checkRuns) {
    if (run.state === 'passed' || run.state === 'skipped' || run.state === 'neutral') continue;
    lines.push(`- ${run.state}: ${run.name}${run.url ? ` — ${run.url}` : ''}`);
    if (run.summary !== null && run.summary.trim() !== '') {
      for (const line of clip(run.summary, 1200).split('\n')) lines.push(`    ${line}`);
    }
  }
  const reviews = pr.reviews.filter(
    (review) => review.state !== 'pending' && (review.state !== 'commented' || review.body !== ''),
  );
  if (reviews.length > 0) {
    lines.push('', 'Reviews:');
    for (const review of reviews.slice(-20)) {
      const body = review.body.trim() === '' ? '' : `: ${clip(review.body, 1500)}`;
      lines.push(`- ${review.author ?? 'someone'} (${review.state})${body}`);
    }
  }
  if (pr.threads.length > 0) {
    lines.push('', 'Review comments (reply with the id in brackets):');
    for (const thread of pr.threads.slice(-40)) {
      const where = `${thread.path}${thread.line === null ? '' : `:${thread.line}`}`;
      thread.comments.forEach((comment, index) => {
        const head =
          index === 0
            ? `- [${comment.id}] ${where}${thread.outdated ? ' (outdated)' : ''}`
            : `  ↳ [${comment.id}]`;
        lines.push(`${head} ${comment.author ?? 'someone'}: ${clip(comment.body, 1500)}`);
      });
    }
  }
  if (pr.comments.length > 0) {
    lines.push('', 'Comments:');
    for (const comment of pr.comments.slice(-20)) {
      lines.push(`- ${comment.author ?? 'someone'}: ${clip(comment.body, 1500)}`);
    }
  }
  return lines.join('\n');
}
