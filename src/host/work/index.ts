import { RpcError } from '../../shared/rpc/errors';
import { MAX_TASKS } from '../../shared/work';
import { idSegment, record, refName, str, strArray, treePaths } from '../git/validate';
import { defineDomain } from '../kernel/domain';
import * as v from '../sessions/engine/validate';
import { workMigrations } from './migrations';
import { WorkService } from './service';

const MAX_THREADS = 500;
const MAX_QUERY = 200;

/**
 * Many Code threads at once: what each one waits for, merging one's work into its base on this
 * computer, a list of tasks started a few at a time, and words found in conversations. It starts
 * after the domains it reads and owns only the `work_*` tables.
 */
export default defineDomain('work', {
  migrations: [...workMigrations],
  setup(ctx) {
    const projects = ctx.service('projects');
    const service = new WorkService({
      db: ctx.db,
      log: ctx.log,
      emit: (event, payload) => ctx.emit(event, payload),
      together: () => ctx.settings.get('work.together'),
      sessions: ctx.service('sessions'),
      code: ctx.service('code'),
      git: ctx.service('git'),
      projects,
      hosting: ctx.service('hosting'),
      checks: ctx.service('checks'),
    });
    ctx.provide('work', service.places());
    const offs = [
      service.start(),
      // A plan that moved may have given a place back.
      ctx.listen('goals.changed', () => service.pump()),
      ctx.listen('goals.removed', () => service.pump()),
      ctx.listen('hosting.pullRequestChanged', ({ threadId, pullRequest }) =>
        service.pullSeen(threadId, pullRequest),
      ),
      ctx.listen('checks.changed', ({ threadId }) => service.tell(threadId)),
      // A copy that is ready, or could not be made, is a place taken or free in the task list.
      ctx.listen('code.workspaceChanged', () => service.pump()),
      projects.onRemoved((projectId) => service.projectRemoved(projectId)),
      ctx.settings.subscribe((change) => {
        if (change.key === 'work.together') service.pump();
      }),
    ];
    ctx.onShutdown(() => {
      service.stop();
      for (const off of offs.splice(0)) off();
    });

    const threadId = (params: unknown): string => idSegment(record(params).threadId, 'threadId');
    const projectId = (params: unknown): string => idSegment(record(params).projectId, 'projectId');
    const baseRef = (params: unknown): string | null => {
      const raw = record(params).baseRef;
      return raw === null || raw === undefined ? null : refName(raw, 'baseRef');
    };
    const query = (params: unknown): string => {
      const raw = record(params).query;
      if (typeof raw !== 'string' || raw.length > MAX_QUERY || raw.includes('\0')) {
        throw new RpcError('invalid_params', 'query must be a short text');
      }
      return raw;
    };

    return {
      overview: () => service.overview(),
      read: (params) =>
        service.read(
          strArray(record(params).threadIds, 'threadIds', MAX_THREADS).map((id) =>
            idSegment(id, 'threadIds'),
          ),
        ),
      ask: (params) => service.ask(threadId(params)),
      merge: (params) => {
        const { paths } = record(params);
        return service.merge(
          threadId(params),
          paths === null || paths === undefined ? null : treePaths(paths),
        );
      },
      undoMerge: (params) => service.undoMerge(idSegment(record(params).id, 'id')),
      base: (params) => service.base(projectId(params), baseRef(params)),
      updateBase: (params) => service.updateBase(projectId(params), baseRef(params)),
      startList: (params) => {
        const p = record(params);
        if (!Array.isArray(p.tasks) || p.tasks.length === 0 || p.tasks.length > MAX_TASKS) {
          throw new RpcError('invalid_params', `tasks must list 1 to ${MAX_TASKS} tasks`);
        }
        return service.startList({
          projectId: projectId(params),
          baseRef: baseRef(params),
          providerId: v.id(p.providerId, 'providerId'),
          controls: v.stringMap(p.controls ?? {}, 'controls'),
          tasks: p.tasks.map((raw) => {
            const task = record(raw, 'task');
            return {
              text: str(task.text, 'task.text', v.MAX_TEXT),
              title: str(task.title, 'task.title', 300),
              ...(Number.isSafeInteger(task.issue) && Number(task.issue) > 0
                ? { issue: Number(task.issue) }
                : {}),
            };
          }),
        });
      },
      tasks: () => service.tasks(),
      dropTasks: (params) =>
        service.dropTasks(
          strArray(record(params).ids, 'ids', MAX_THREADS).map((id) => idSegment(id, 'ids')),
        ),
      resumeTasks: () => service.resumeTasks(),
      issues: (params) => service.issues(projectId(params)),
      find: (params) => service.find(query(params)),
      findIn: (params) => service.findIn(threadId(params), query(params)),
    };
  },
});
