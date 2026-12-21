import type { DiffScope, HunkRef, ShipOptions, ShipPlan } from '../../shared/git';
import { RpcError } from '../../shared/rpc/errors';
import { defineDomain } from '../kernel/domain';
import { parentPortBridge } from './os-bridge';
import { GitService } from './service';
import type { TextWriter } from './texts';
import {
  absolutePath,
  bool,
  folderPath,
  idSegment,
  int,
  oneOf,
  optBool,
  optStr,
  record,
  refName,
  str,
  strArray,
  textValue,
  treePath,
  treePaths,
} from './validate';
import { worktreeMigrations } from './worktrees';

export default defineDomain('git', {
  migrations: [...worktreeMigrations],
  setup(ctx) {
    const sessions = ctx.service('sessions');
    const hosting = ctx.service('hosting');
    const projects = ctx.service('projects');
    const service = new GitService({
      dataDir: ctx.dataDir,
      db: ctx.db,
      log: ctx.log,
      emit: (event, payload) => ctx.emit(event, payload),
      busy: (label) => ctx.busy.hold(label),
      settings: {
        branchPrefix: () => ctx.settings.get('git.branchPrefix'),
        fetchMinutes: () => ctx.settings.get('git.fetchMinutes'),
        worktreeCleanup: () => ctx.settings.get('git.worktreeCleanup'),
      },
      writer: (): TextWriter | null => {
        try {
          const generate = sessions.generate;
          return typeof generate === 'function' ? { generate } : null;
        } catch {
          return null;
        }
      },
      hosting: () => {
        try {
          return hosting.forGit;
        } catch {
          return null;
        }
      },
      projects: () => {
        try {
          return projects.forGit;
        } catch {
          return null;
        }
      },
      os: parentPortBridge(),
    });
    ctx.provide('git', service);
    ctx.onShutdown(() => service.shutdown());

    return {
      installation: () => service.installation(),
      inspect: (params) => service.inspect(folderPath(record(params).folder), true),
      status: (params) => service.status(folderPath(record(params).folder)),
      head: (params) => service.folderHead(folderPath(record(params).folder)),
      watch: (params, peer) => {
        const folders = strArray(record(params).folders, 'folders', 64);
        service.watchFor(
          peer.id,
          folders.map((folder) => absolutePath(folder, 'folder')),
        );
      },

      diff: (params) => {
        const p = record(params);
        return service.diff(folderPath(p.folder), scope(p.scope));
      },
      fileDiff: (params) => {
        const p = record(params);
        return service.fileDiff(folderPath(p.folder), scope(p.scope), treePath(p.path), {
          force: bool(p.force, 'force', false),
          context: int(p.context, 'context', 0, 1000, 3),
          ignoreWhitespace: bool(p.ignoreWhitespace, 'ignoreWhitespace', false),
        });
      },
      fileContent: (params) => {
        const p = record(params);
        const ref = p.ref === null || p.ref === undefined ? null : refName(p.ref);
        return service.fileContent(
          folderPath(p.folder),
          ref,
          treePath(p.path),
          bool(p.force, 'force', false),
        );
      },
      log: (params) => {
        const p = record(params);
        const ref = p.ref === null || p.ref === undefined ? null : refName(p.ref);
        return service.log(
          folderPath(p.folder),
          ref,
          bool(p.onlyBranch, 'onlyBranch', false),
          int(p.limit, 'limit', 1, 1000, 100),
        );
      },

      snapshot: (params) => {
        const p = record(params);
        return service.snapshot(folderPath(p.folder), idSegment(p.threadId, 'threadId'));
      },
      restoreSnapshot: (params) => {
        const p = record(params);
        return service.restoreSnapshot(
          folderPath(p.folder),
          refName(p.snapshot, 'snapshot'),
          p.paths === null || p.paths === undefined ? null : treePaths(p.paths),
        );
      },
      previewRestore: (params) => {
        const p = record(params);
        return service.previewRestore(
          folderPath(p.folder),
          refName(p.snapshot, 'snapshot'),
          p.paths === null || p.paths === undefined ? null : treePaths(p.paths),
        );
      },
      pruneSnapshots: async (params) => {
        const p = record(params);
        const ids = strArray(p.threadIds, 'threadIds', 10_000).map((id) =>
          idSegment(id, 'threadIds'),
        );
        return { removed: await service.pruneSnapshots(folderPath(p.folder), ids) };
      },

      branches: (params) => service.branches(folderPath(record(params).folder)),
      createBranch: (params) => {
        const p = record(params);
        return service.createBranch(
          folderPath(p.folder),
          refName(p.name, 'name'),
          p.from === null || p.from === undefined ? null : refName(p.from, 'from'),
          bool(p.checkout, 'checkout', true),
        );
      },
      switchBranch: (params) => {
        const p = record(params);
        return service.switchBranch(folderPath(p.folder), refName(p.name, 'name'));
      },
      renameBranch: (params) => {
        const p = record(params);
        return service.renameBranch(
          folderPath(p.folder),
          refName(p.from, 'from'),
          refName(p.to, 'to'),
        );
      },
      deleteBranch: (params) => {
        const p = record(params);
        return service.deleteBranch(
          folderPath(p.folder),
          refName(p.name, 'name'),
          bool(p.force, 'force', false),
          bool(p.remote, 'remote', false),
        );
      },

      worktrees: (params) => service.worktrees(folderPath(record(params).folder)),
      createWorktree: (params) => {
        const p = record(params);
        return service.createWorktree({
          folder: folderPath(p.folder),
          operationId: optStr(p.operationId, 'operationId', 128),
          slug: str(p.slug, 'slug', 200),
          baseRef:
            p.baseRef === null || p.baseRef === undefined ? null : refName(p.baseRef, 'baseRef'),
          threadId:
            p.threadId === null || p.threadId === undefined
              ? null
              : idSegment(p.threadId, 'threadId'),
          fetch: bool(p.fetch, 'fetch', true),
        });
      },
      removeWorktree: (params) => {
        const p = record(params);
        return service.removeWorktree(
          absolutePath(p.path, 'path'),
          bool(p.force, 'force', false),
          oneOf(
            p.deleteBranch,
            'deleteBranch',
            ['ifMerged', 'always', 'never'] as const,
            'ifMerged',
          ),
        );
      },
      pruneWorktrees: async (params) => ({
        pruned: await service.pruneWorktrees(folderPath(record(params).folder)),
      }),
      worktreeUsage: (params) => service.worktreeUsage(folderPath(record(params).folder)),

      identity: (params) => service.identity(folderPath(record(params).folder)),
      setIdentity: (params) => {
        const p = record(params);
        const name = str(p.name, 'name', 200).trim();
        const email = str(p.email, 'email', 320).trim();
        if (/[\r\n<>]/.test(name) || /[\s<>]/.test(email) || !email.includes('@')) {
          throw new RpcError('invalid_params', 'The name or email is not valid');
        }
        return service.setIdentity(
          folderPath(p.folder),
          name,
          email,
          oneOf(p.scope, 'scope', ['repository', 'global'] as const),
        );
      },
      stage: (params) => {
        const p = record(params);
        return service.stage(folderPath(p.folder), optPaths(p.paths), hunkRef(p.hunk));
      },
      unstage: (params) => {
        const p = record(params);
        return service.unstage(folderPath(p.folder), optPaths(p.paths), hunkRef(p.hunk));
      },
      commit: (params) => {
        const p = record(params);
        const message = record(p.message, 'message');
        return service.commit(
          folderPath(p.folder),
          {
            subject: str(message.subject, 'message.subject', 1000),
            body: textValue(message.body, 'message.body'),
          },
          optPaths(p.paths),
          bool(p.amend, 'amend', false),
          bool(p.force, 'force', false),
          optStr(p.operationId, 'operationId', 128),
        );
      },
      discard: (params) => {
        const p = record(params);
        const hunk = hunkRef(p.hunk);
        const paths = hunk ? [] : treePaths(p.paths);
        if (!hunk && paths.length === 0)
          throw new RpcError('invalid_params', 'Name the files to discard');
        return service.discard(folderPath(p.folder), paths, hunk);
      },
      abortOperation: (params) => {
        const p = record(params);
        return service.abortOperation(
          folderPath(p.folder),
          oneOf(p.operation, 'operation', ['merge', 'rebase', 'cherryPick', 'revert'] as const),
          idSegment(p.threadId, 'threadId'),
        );
      },

      fetch: async (params) => ({
        fetchedAt: await service.fetch(folderPath(record(params).folder)),
      }),
      push: (params) => {
        const p = record(params);
        return service.push(folderPath(p.folder), optStr(p.operationId, 'operationId', 128));
      },
      pull: (params) => {
        const p = record(params);
        return service.pull(folderPath(p.folder), optStr(p.operationId, 'operationId', 128));
      },

      nextStep: (params) => service.nextStep(folderPath(record(params).folder)),
      ship: (params) => {
        const p = record(params);
        return service.ship(folderPath(p.folder), shipPlan(p.plan), shipOptions(p.options));
      },
      draftTexts: (params) => {
        const p = record(params);
        return service.draftTexts(
          folderPath(p.folder),
          oneOf(p.purpose, 'purpose', ['branchName', 'commitMessage', 'pullRequest'] as const),
          optPaths(p.paths),
        );
      },
      cancel: (params) => ({
        cancelled: service.cancel(str(record(params).operationId, 'operationId', 128)),
      }),
    };
  },
});

function optPaths(value: unknown): string[] | null {
  return value === null || value === undefined ? null : treePaths(value);
}

function hunkRef(value: unknown): HunkRef | null {
  if (value === null || value === undefined) return null;
  const p = record(value, 'hunk');
  const header = str(p.header, 'hunk.header', 2000);
  if (!header.startsWith('@@ '))
    throw new RpcError('invalid_params', 'hunk.header must be a hunk header');
  return { path: treePath(p.path, 'hunk.path'), header };
}

function scope(value: unknown): DiffScope {
  const p = record(value, 'scope');
  const kind = oneOf(p.kind, 'scope.kind', [
    'uncommitted',
    'staged',
    'unstaged',
    'branch',
    'commit',
    'range',
    'snapshots',
  ] as const);
  switch (kind) {
    case 'uncommitted':
    case 'staged':
    case 'unstaged':
      return { kind };
    case 'branch':
      return {
        kind,
        base: p.base === null || p.base === undefined ? null : refName(p.base, 'scope.base'),
      };
    case 'commit':
      return { kind, ref: refName(p.ref, 'scope.ref') };
    case 'range':
      return { kind, from: refName(p.from, 'scope.from'), to: refName(p.to, 'scope.to') };
    case 'snapshots':
      return {
        kind,
        from: refName(p.from, 'scope.from'),
        to: p.to === null || p.to === undefined ? null : refName(p.to, 'scope.to'),
      };
  }
}

/** The plan comes back from the renderer: only the fields the guard and the steps use are trusted. */
function shipPlan(value: unknown): ShipPlan {
  const p = record(value, 'plan');
  const facts = record(p.facts, 'plan.facts');
  const action = oneOf(p.action, 'plan.action', [
    'commit',
    'commitPush',
    'commitPushOpen',
    'push',
    'pushOpen',
    'open',
    'pull',
    'sync',
    'view',
    'merge',
    'nothing',
  ] as const);
  const pr =
    facts.pullRequest === null || facts.pullRequest === undefined
      ? null
      : record(facts.pullRequest, 'plan.facts.pullRequest');
  return {
    ...(p as unknown as ShipPlan),
    action,
    newBranch: bool(p.newBranch, 'plan.newBranch', false),
    facts: {
      ...(facts as unknown as ShipPlan['facts']),
      branch: optStr(facts.branch, 'plan.facts.branch', 512),
      head: optStr(facts.head, 'plan.facts.head', 128),
      pullRequest:
        pr === null
          ? null
          : ({
              ...(pr as unknown as NonNullable<ShipPlan['facts']['pullRequest']>),
              number: int(pr.number, 'plan.facts.pullRequest.number', 1, 1e9),
              headSha: str(pr.headSha, 'plan.facts.pullRequest.headSha', 128),
            } as NonNullable<ShipPlan['facts']['pullRequest']>),
    },
  };
}

function shipOptions(value: unknown): ShipOptions {
  const p = value === null || value === undefined ? {} : record(value, 'options');
  const message =
    p.commitMessage === null || p.commitMessage === undefined
      ? null
      : record(p.commitMessage, 'commitMessage');
  const pullRequest =
    p.pullRequest === null || p.pullRequest === undefined
      ? null
      : record(p.pullRequest, 'pullRequest');
  return {
    operationId: optStr(p.operationId, 'operationId', 128),
    threadId:
      p.threadId === null || p.threadId === undefined ? null : idSegment(p.threadId, 'threadId'),
    newBranch: optBool(p.newBranch, 'newBranch'),
    branchName: optStr(p.branchName, 'branchName', 200),
    commitMessage:
      message === null
        ? null
        : {
            subject: str(message.subject, 'commitMessage.subject', 1000),
            body: textValue(message.body, 'commitMessage.body'),
          },
    pullRequest:
      pullRequest === null
        ? null
        : {
            title: str(pullRequest.title, 'pullRequest.title', 1000),
            body: textValue(pullRequest.body, 'pullRequest.body'),
          },
    draft: optBool(p.draft, 'draft'),
    paths: optPaths(p.paths),
  };
}
