import { CHECKS_LIMITS, type ChecksConfig, type OwnCheck } from '../../shared/checks';
import { RpcError } from '../../shared/rpc/errors';
import { bool, idSegment, oneOf, record, str, strArray } from '../git/validate';
import { defineDomain } from '../kernel/domain';
import { ChecksService } from './service';
import { ChecksStore, checksMigrations } from './store';

/** A person's own check: a name and a command line, both on one line. */
function ownOf(raw: unknown, index: number): OwnCheck {
  const p = record(raw, `own[${index}]`);
  const name = str(p.name, `own[${index}].name`, CHECKS_LIMITS.name).trim();
  const command = str(p.command, `own[${index}].command`, CHECKS_LIMITS.command).trim();
  if (name === '' || command === '' || /[\r\n]/.test(name + command)) {
    throw new RpcError('invalid_params', `own[${index}] must be one line of text`);
  }
  return { name, command };
}

function configPatch(raw: unknown): Partial<ChecksConfig> {
  const p = record(raw, 'config');
  const patch: { -readonly [K in keyof ChecksConfig]?: ChecksConfig[K] } = {};
  if (p.removed !== undefined) patch.removed = strArray(p.removed, 'removed', 100);
  if (p.own !== undefined) {
    if (!Array.isArray(p.own) || p.own.length > CHECKS_LIMITS.ownChecks) {
      throw new RpcError('invalid_params', 'own must be a short list');
    }
    patch.own = p.own.map(ownOf);
  }
  if (p.testsAfterTurn !== undefined)
    patch.testsAfterTurn = bool(p.testsAfterTurn, 'testsAfterTurn');
  if (p.sendFailures !== undefined) patch.sendFailures = bool(p.sendFailures, 'sendFailures');
  return patch;
}

/**
 * A project's own checks after each Code turn that changed files: found, run, kept on the turn,
 * and sent to the agent on a press. Owns the `checks_*` tables.
 */
export default defineDomain('checks', {
  migrations: [...checksMigrations],
  setup(ctx) {
    const sessions = ctx.service('sessions');
    const code = ctx.service('code');
    const projects = ctx.service('projects');
    const store = new ChecksStore(ctx.db);
    const service = new ChecksService({
      store,
      log: ctx.log,
      emit: (event, payload) => ctx.emit(event, payload),
      language: () => ctx.settings.get('general.language'),
      sessions: () => sessions,
      code: () => code,
      projectPath: async (projectId) => {
        try {
          return (await projects.get(projectId)).path;
        } catch {
          return null;
        }
      },
    });
    // An agent's work in Code is over once its checks ran, and their failures go back to it.
    ctx.provide('checks', {
      latest: (id) => service.latest(id),
      turns: (id) => service.turns(id),
      found: (turn) => service.found(turn),
      send: (id, turn) => service.send(id, turn),
    });
    service.start();
    const offProjects = projects.onRemoved((projectId) => service.removeProject(projectId));
    ctx.onShutdown(() => {
      offProjects();
      service.stop();
    });

    const threadId = (params: unknown): string => idSegment(record(params).threadId, 'threadId');
    const turnId = (params: unknown): string => idSegment(record(params).turnId, 'turnId');
    const projectId = (params: unknown): string => idSegment(record(params).projectId, 'projectId');

    return {
      turns: (params) => service.turns(threadId(params)),
      output: (params) => service.output(threadId(params), turnId(params)),
      run: (params) =>
        service.run(
          threadId(params),
          turnId(params),
          oneOf(record(params).which, 'which', ['tests', 'again'] as const),
        ),
      stop: (params) => service.stopThread(threadId(params)),
      send: (params) => service.send(threadId(params), turnId(params)),
      message: (params) => service.message(threadId(params), turnId(params)),
      project: (params) => service.project(projectId(params)),
      setProject: (params) =>
        service.setProject(projectId(params), configPatch(record(params).config)),
    };
  },
});
