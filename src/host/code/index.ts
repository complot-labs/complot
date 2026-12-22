import { dependenciesOf } from '../../node/dependencies';
import { MAX_RUNS } from '../../shared/code-groups';
import { RpcError } from '../../shared/rpc/errors';
import {
  bool,
  folderPath,
  idSegment,
  oneOf,
  record,
  refName,
  str,
  strArray,
} from '../git/validate';
import { defineDomain } from '../kernel/domain';
import { SESSION_ID } from '../sessions/earlier';
import * as v from '../sessions/engine/validate';
import { GroupStore } from './groups';
import { codeMigrations } from './migrations';
import { RemovalStore } from './removals';
import { CodeService } from './service';
import { CodeStore } from './store';
import { UndoStore } from './undos';

const MAX_THREADS = 500;
/** Base64 of the largest picture the composer accepts, with room for padding. */
const MAX_IMAGE_TEXT = 7 * 1024 * 1024;

/** An earlier session to continue: an id the tool's command line can only read as an id. */
function resumeOf(raw: unknown): { sessionId: string; title: string | null } {
  const p = record(raw);
  const sessionId = p.sessionId;
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) {
    throw new RpcError('invalid_params', 'resume.sessionId is not a session id');
  }
  return { sessionId, title: v.optStr(p.title, 'title', 500) };
}

/**
 * The Code section's host side: where each thread runs, the snapshots around
 * its turns, drafts, and what archiving or deleting a thread does to its
 * worktree. It composes the sessions, git, projects and files services and
 * owns only the `code_*` tables.
 */
export default defineDomain('code', {
  migrations: [...codeMigrations],
  setup(ctx) {
    const sessions = ctx.service('sessions');
    const git = ctx.service('git');
    const projects = ctx.service('projects');
    const hosting = ctx.service('hosting');
    const files = ctx.service('files');
    const accounts = ctx.service('accounts');
    const service = new CodeService({
      dataDir: ctx.dataDir,
      store: new CodeStore(ctx.db),
      groups: new GroupStore(ctx.db),
      removals: new RemovalStore(ctx.db),
      undos: new UndoStore(ctx.db),
      log: ctx.log,
      emit: (event, payload) => ctx.emit(event, payload),
      language: () => ctx.settings.get('general.language'),
      afterLaunch: (task) => ctx.afterLaunch(task),
      sessions: () => sessions,
      git: () => git,
      projects: () => projects,
      accounts: () => accounts,
      hosting: () => {
        try {
          return { links: hosting.links.bind(hosting), summary: hosting.summary.bind(hosting) };
        } catch {
          return null;
        }
      },
    });
    service.start();
    ctx.onShutdown(() => service.stop());
    ctx.provide('code', {
      onTurn: (listener) => service.onTurn(listener),
      workspace: (id) => service.workspace(id),
      startThread: ({ title, origin, ...params }) =>
        origin === undefined
          ? service.startThread(params)
          : service.startThread(params, { title: title ?? null, origin }),
      carry: (thread) => service.carry(thread),
      turns: (id) => service.turns(id),
      recountChanges: (id) => service.recountChanges(id),
      leaveWorktree: (id, mergedHead) => service.leaveWorktree(id, mergedHead),
      makeCopy: (params) => service.makeCopy(params),
      remakeCopy: (params) => service.remakeCopy(params),
      dropCopy: (folder) => service.dropCopy(folder),
      adopt: (params) => service.adopt(params),
    });
    // Before a message reaches a thread's tool: its folder is there, and the tool knows what the
    // person undid of its work.
    const offBefore = sessions.addBeforeMessage?.((thread) => service.beforeMessage(thread));
    if (offBefore !== undefined) ctx.onShutdown(offBefore);
    // A thread that goes on with another tool tells it where the work stands (`carry.ts`).
    const offCarry = sessions.addCarrySource?.((thread) => service.carry(thread));
    if (offCarry !== undefined) ctx.onShutdown(offCarry);
    // Scratch folders and stored pictures are the app's own: the files domain may read them.
    const offRoots = files.addRootSource(() => [service.scratchDir, service.attachmentsDir]);
    ctx.onShutdown(offRoots);

    const threadId = (params: unknown): string => idSegment(record(params).threadId, 'threadId');
    const threadIds = (params: unknown): string[] =>
      strArray(record(params).threadIds, 'threadIds', MAX_THREADS).map((id) =>
        idSegment(id, 'threadIds'),
      );
    const runIds = (raw: unknown): string[] =>
      strArray(raw, 'keep', MAX_RUNS).map((id) => idSegment(id, 'keep'));

    return {
      workspaces: () => service.workspaces(),
      startThread: (params) => {
        const p = record(params);
        const text = p.firstMessage;
        if (typeof text !== 'string' || text.length > v.MAX_TEXT || text.includes('\0')) {
          throw new RpcError('invalid_params', 'firstMessage must be text');
        }
        return service.startThread({
          projectId:
            p.projectId === null || p.projectId === undefined
              ? null
              : idSegment(p.projectId, 'projectId'),
          workspace: oneOf(p.workspace, 'workspace', ['root', 'worktree', 'default'] as const),
          baseRef: p.baseRef === null || p.baseRef === undefined ? null : refName(p.baseRef),
          providerId: v.id(p.providerId, 'providerId'),
          controls: v.stringMap(p.controls ?? {}, 'controls'),
          firstMessage: text,
          attachments: v.attachments(p.attachments ?? []),
          ...(p.drawn === undefined || p.drawn === null ? {} : { drawn: v.drawn(p.drawn) }),
          ...(p.accountHome === undefined || p.accountHome === null
            ? {}
            : { accountHome: idSegment(p.accountHome, 'accountHome') }),
          ...(p.resume === undefined || p.resume === null ? {} : { resume: resumeOf(p.resume) }),
        });
      },
      prepareSpare: (params) => {
        const p = record(params);
        return service.prepareSpare(
          idSegment(p.projectId, 'projectId'),
          p.baseRef === null || p.baseRef === undefined ? null : refName(p.baseRef),
        );
      },
      releaseSpare: (params) =>
        service.releaseSpare(idSegment(record(params).projectId, 'projectId')),
      resolveWorkspace: (params) =>
        service.resolveWorkspace(
          threadId(params),
          oneOf(record(params).workspace, 'workspace', ['root', 'worktree'] as const),
        ),
      stopPreparation: (params) =>
        service.stopPreparation(threadId(params), record(params).startNow === true),
      sendLater: (params) => {
        const p = record(params);
        const text = p.text;
        if (typeof text !== 'string' || text.length > v.MAX_TEXT || text.includes('\0')) {
          throw new RpcError('invalid_params', 'text must be text');
        }
        return service.sendLater(threadId(params), {
          text,
          attachments: v.attachments(p.attachments ?? []),
        });
      },
      editLater: (params) => {
        const p = record(params);
        const text = p.text;
        if (
          text !== null &&
          (typeof text !== 'string' || text.length > v.MAX_TEXT || text.includes('\0'))
        ) {
          throw new RpcError('invalid_params', 'text must be text or null');
        }
        return service.editLater(
          threadId(params),
          idSegment(p.id, 'id'),
          text,
          p.attachments === undefined ? undefined : v.attachments(p.attachments),
        );
      },
      dependencies: (params) => dependenciesOf(folderPath(record(params).folder)),
      pin: (params) => {
        const pinned = record(params).pinned;
        if (typeof pinned !== 'boolean') {
          throw new RpcError('invalid_params', 'pinned must be a boolean');
        }
        return service.pin(threadId(params), pinned);
      },
      forkThread: (params) => service.forkThread(threadId(params)),
      archive: (params) => {
        const archived = record(params).archived;
        if (typeof archived !== 'boolean') {
          throw new RpcError('invalid_params', 'archived must be a boolean');
        }
        return service.archive(threadIds(params), archived);
      },
      removalPreview: (params) => service.removalPreview(threadIds(params)),
      remove: (params) => service.remove(threadIds(params)),
      removeProject: (params) =>
        service.removeProject(idSegment(record(params).projectId, 'projectId')),
      removalFailures: () => service.removalFailures(),

      turns: (params) => service.turns(threadId(params)),
      turnChanges: (params) =>
        service.turnChanges(threadId(params), idSegment(record(params).turnId, 'turnId')),
      undoTurn: (params) =>
        service.undoTurn(
          threadId(params),
          idSegment(record(params).turnId, 'turnId'),
          bool(record(params).since, 'since', false),
        ),
      putBack: (params) =>
        service.putBack(threadId(params), idSegment(record(params).undoId, 'undoId')),
      undoPreview: (params) =>
        service.undoPreview(
          threadId(params),
          idSegment(record(params).turnId, 'turnId'),
          bool(record(params).since, 'since', false),
        ),

      drafts: () => service.drafts(),
      setDraft: (params) => {
        const p = record(params);
        service.setDraft(idSegment(p.key, 'key'), p.draft ?? null);
      },
      storeImage: (params) => {
        const p = record(params);
        return service.storeImage(str(p.name, 'name', 300), str(p.data, 'data', MAX_IMAGE_TEXT));
      },

      suggestions: (params) =>
        service.suggestions(idSegment(record(params).projectId, 'projectId')),
      refreshChanges: (params) => service.refreshChanges(threadIds(params)),
      recountChanges: (params) => service.recountChanges(threadId(params)),

      startGroup: (params) => {
        const p = record(params);
        const text = p.firstMessage;
        if (typeof text !== 'string' || text.length > v.MAX_TEXT || text.includes('\0')) {
          throw new RpcError('invalid_params', 'firstMessage must be text');
        }
        if (!Array.isArray(p.runs) || p.runs.length < 2 || p.runs.length > MAX_RUNS) {
          throw new RpcError('invalid_params', `runs must list 2 to ${MAX_RUNS} tools`);
        }
        return service.startGroup({
          projectId: idSegment(p.projectId, 'projectId'),
          baseRef: p.baseRef === null || p.baseRef === undefined ? null : refName(p.baseRef),
          runs: p.runs.map((raw) => {
            const run = record(raw);
            return {
              providerId: v.id(run.providerId, 'providerId'),
              controls: v.stringMap(run.controls ?? {}, 'controls'),
            };
          }),
          firstMessage: text,
          attachments: v.attachments(p.attachments ?? []),
        });
      },
      groups: () => service.groups(),
      groupResults: (params) => service.groupResults(idSegment(record(params).groupId, 'groupId')),
      discardPreview: (params) =>
        service.discardPreview(
          idSegment(record(params).groupId, 'groupId'),
          runIds(record(params).keep),
        ),
      keepRuns: (params) =>
        service.keepRuns(idSegment(record(params).groupId, 'groupId'), runIds(record(params).keep)),
    };
  },
});
