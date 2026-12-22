import type { Agent, AttentionItem } from '../../shared/agents';
import type { PolicyMode } from '../../shared/browser';
import {
  type CodeAccess,
  GOAL_LIMITS,
  type Goal,
  type OwnerChoice,
  type StartedInCode,
  type TaskChange,
  type TaskOwner,
  TEAM_IDS,
  type TeamId,
} from '../../shared/goals';
import type { Project } from '../../shared/projects';
import { RpcError } from '../../shared/rpc/errors';
import { accessRisk, clampControls, safeControls } from '../agents/access';
import { realClock } from '../agents/scheduler';
import { idSegment, record } from '../git/validate';
import { defineDomain } from '../kernel/domain';
import type { HostServices } from '../services';
import * as v from '../sessions/engine/validate';
import { ToolError } from '../tools/types';
import { type ChecksPort, CodeWorks } from './code-work';
import { codeBackForModel, codeTaskForModel } from './framing';
import { GoalError, GoalRunner } from './runner';
import { CodeAccessStore, type CodeWork, CodeWorkStore, GoalStore, goalsMigrations } from './store';
import { goalWords, teamStrings } from './strings';
import { firstWords } from './tasks';
import { draftsOf, readyTeams } from './teams';
import { codeToolset, type GoalToolHost, planToolset } from './tools';

/** Threads of Code one agent starts in an hour, outside a plan. */
const CODE_PER_HOUR = 20;
const PLANS_SHOWN = 60;

/** Refusals reach the interface with their own words. */
async function guard<T>(work: () => T | Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof GoalError) throw new RpcError(error.code as never, error.message);
    throw error;
  }
}

function text(value: unknown, what: string, limit: number): string {
  if (typeof value !== 'string' || value.length > limit || value.includes('\0')) {
    throw new RpcError('invalid_params', `${what} must be text up to ${limit} characters`);
  }
  return value;
}

function taskNumber(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new RpcError('invalid_params', 'task must be a task number');
  }
  return value;
}

function ownerChoice(value: unknown): OwnerChoice {
  const p = record(value, 'to');
  if (p.kind === 'agent') return { kind: 'agent', agentId: idSegment(p.agentId, 'agentId') };
  if (p.kind === 'code') return { kind: 'code', projectId: idSegment(p.projectId, 'projectId') };
  throw new RpcError('invalid_params', 'to must be an agent or a project');
}

function changeOf(value: unknown): TaskChange {
  const p = record(value, 'change');
  switch (p.kind) {
    case 'stop':
    case 'again':
      return { kind: p.kind };
    case 'give':
      return { kind: 'give', to: ownerChoice(p.to) };
    case 'say':
      return { kind: 'say', text: text(p.text, 'text', GOAL_LIMITS.word) };
    default:
      throw new RpcError('invalid_params', 'change must be give, stop, say or again');
  }
}

function teamId(value: unknown): TeamId {
  if (!(TEAM_IDS as readonly unknown[]).includes(value)) {
    throw new RpcError('invalid_params', 'No such team');
  }
  return value as TeamId;
}

/**
 * The goals domain: the chief of staff's plans and the work agents hand to Code. It owns the
 * `goals_*` tables and decides nothing with a model: it runs plans over the agents, sessions and
 * Code domains, and starts after all of them.
 */
export default defineDomain('goals', {
  migrations: [...goalsMigrations],
  async setup(ctx) {
    const agents = ctx.service('agents');
    const sessions = ctx.service('sessions');
    const code = ctx.service('code');
    const projects = ctx.service('projects');
    const tools = ctx.service('tools');
    const plans = agents.plans;
    if (plans === undefined) throw new Error('The agents domain gives no plans');
    const access = new CodeAccessStore(ctx.db);
    const workStore = new CodeWorkStore(ctx.db);
    const words = () => goalWords[ctx.settings.get('general.language')];
    const offs: (() => void)[] = [];

    // ------------------------------------------------------------ projects

    const known = new Map<string, Project>();
    for (const project of await projects.list()) known.set(project.id, project);
    offs.push(ctx.listen('projects.changed', (project) => void known.set(project.id, project)));
    offs.push(
      projects.onRemoved((id) => {
        known.delete(id);
        access.forgetProject(id);
      }),
    );
    const project = (id: string) => {
      const found = known.get(id);
      return found === undefined || !found.exists ? null : { id: found.id, name: found.name };
    };
    /** Projects a thread can have a worktree of its own in. */
    const codeProjects = (): Project[] =>
      [...known.values()].filter((entry) => entry.exists && entry.git.isRepository);
    const projectNamed = (named: string): Project => {
      const wanted = named.trim().toLowerCase();
      const all = codeProjects();
      const found =
        all.find((entry) => entry.id === named || entry.name.toLowerCase() === wanted) ??
        all.find((entry) =>
          entry.path
            .replace(/[\\/]+$/, '')
            .toLowerCase()
            .endsWith(wanted),
        );
      if (wanted === '' || found === undefined) {
        const names = all.map((entry) => entry.name).join(', ');
        throw new GoalError(
          names === ''
            ? 'The person has no project under git, so nothing can be done in Code.'
            : `Name one of the person's projects: ${names}.`,
        );
      }
      return found;
    };

    /** The same, for one that was added a moment ago: whether it is under git is still being read. */
    const findProject = async (named: string): Promise<Project> => {
      try {
        return projectNamed(named);
      } catch {
        for (const id of [...known.keys()]) {
          await projects.whenDetected(id).catch(() => undefined);
        }
        for (const project of await projects.list()) known.set(project.id, project);
        return projectNamed(named);
      }
    };

    // ------------------------------------------------------- access to Code

    const mayUseCode = (agent: Agent): boolean => access.get(agent.id).on ?? agent.primary;
    const codeAccess = (agentId: string): CodeAccess => {
      const agent = agents.get(agentId);
      const given = access.get(agentId);
      return {
        agentId,
        on: agent === null ? false : mayUseCode(agent),
        projects: given.projects.flatMap((entry) => {
          const now = project(entry.projectId);
          return now === null ? [] : [{ projectId: now.id, name: now.name }];
        }),
        tool: given.tool,
      };
    };
    const accessMoved = (agentId: string): CodeAccess => {
      const now = codeAccess(agentId);
      ctx.emit('codeAccessChanged', now);
      return now;
    };
    const allow = (agentId: string, projectId: string): void => {
      const found = project(projectId);
      if (found === null) throw new GoalError('That project is gone', 'goals.not_found');
      access.allow(agentId, found.id, found.name, Date.now());
      accessMoved(agentId);
    };
    /**
     * The widest access a thread may start with: the agent's own, and no more than the level of
     * the turn that asked for it allows (`agents/steered.ts`). One that asks about everything
     * starts nothing but careful threads.
     */
    const ceiling = async (agent: Agent, level: PolicyMode): Promise<number> =>
      Math.min(await plans.access(agent), { ask: 0, guided: 1, free: 2 }[level]);
    /**
     * The tool a thread started for an agent runs on: the one the person chose for its work in
     * Code, else the one their own new threads take. Its access never goes past the agent's own.
     */
    const codeTool = async (agent: Agent, level: PolicyMode) => {
      const chosen = access.get(agent.id).tool;
      const last = ctx.settings.get('code.lastProvider');
      const providerId =
        [chosen?.providerId, last, agent.providerId].find(
          (id): id is string => id !== undefined && id !== '' && sessions.isReady(id),
        ) ?? agent.providerId;
      const requested =
        chosen !== null && chosen.providerId === providerId
          ? chosen.controls
          : (ctx.settings.get('code.lastControls')[providerId] ?? {});
      const controls = await sessions.controls({ providerId, values: requested });
      const values = safeControls(controls, requested);
      return { providerId, controls: clampControls(controls, values, await ceiling(agent, level)) };
    };
    const widerThan = async (
      threadId: string,
      agent: Agent,
      level: PolicyMode,
    ): Promise<boolean> => {
      const thread = sessions.thread({ id: threadId });
      if (thread === null) return false;
      const controls = await sessions.controls({
        providerId: thread.providerId,
        values: thread.controls,
      });
      return accessRisk(controls, thread.controls) > (await ceiling(agent, level));
    };

    // ------------------------------------------------------- the two engines

    const service = <K extends keyof HostServices>(name: K): HostServices[K] | null => {
      try {
        const found = ctx.service(name);
        // A lazy handle throws on use when nobody provides it.
        void Object.keys(found as object);
        return found;
      } catch {
        return null;
      }
    };
    const viewWork = (work: CodeWork): StartedInCode => ({
      threadId: work.threadId as string,
      agentId: work.agentId,
      goalId: work.goalId,
      task: work.task,
      title: work.title,
      projectName: work.projectName,
      state: work.state === 'checking' || work.state === 'limited' ? 'working' : work.state,
      hold: works.isOpen(work) ? works.holdOf(work) : null,
      code: work.code,
      error: work.error,
    });
    const showWork = (work: CodeWork): void => {
      if (work.threadId !== null) ctx.emit('startedInCode', viewWork(work));
    };
    const works: CodeWorks = new CodeWorks({
      clock: realClock,
      log: ctx.log.child('code'),
      store: workStore,
      sessions,
      code: {
        startThread: (params) => code.startThread(params),
        carry: (thread) => code.carry(thread),
        workspace: (id) => code.workspace(id),
        changed: (id) => {
          let added = 0;
          let removed = 0;
          for (const turn of code.turns(id)) {
            added += turn.changes?.added ?? 0;
            removed += turn.changes?.removed ?? 0;
          }
          return { added, removed };
        },
      },
      checks: () => service('checks') as ChecksPort | null,
      hosting: () => {
        const hosting = service('hosting');
        return hosting === null
          ? null
          : {
              links: (id) => hosting.links(id),
              summary: (repo, number) => hosting.summary(repo, number),
            };
      },
      waitOn: (thread) => plans.team.waitOn(thread),
      waitAfter: (thread, outcome) => plans.team.waitAfter(thread, outcome),
      hasPlace: (work) => work.goalId === null || runner.hasPlace(),
      moved: (work) => {
        runner.workMoved(work);
        // An agent goes on with a thread it had left: it is not the person's for now.
        if (work.threadId !== null && handed?.has(work.threadId) === true) moreHanded();
        plans.attentionMoved();
        showWork(work);
      },
      ended: (work, result) => {
        plans.attentionMoved();
        showWork(work);
        moreHanded();
        if (work.goalId !== null) {
          runner.workEnded(work, result);
          return;
        }
        // Not of a plan: its result is the next message of the agent that started it.
        const agent = agents.get(work.agentId);
        if (work.fromThreadId === null || agent === null || agent.paused) return;
        if (work.state !== 'answered' && work.state !== 'failed' && work.state !== 'stopped')
          return;
        void sessions
          .send({
            threadId: work.fromThreadId,
            text: codeBackForModel({
              project: work.projectName,
              title: work.title,
              state: work.state,
              text: work.text,
              error: work.error,
              code: result,
            }),
            attachments: [],
            whenBusy: 'queue',
            origin: { kind: 'code', workId: work.id, said: work.text },
          })
          .catch((error: unknown) => ctx.log.warn('work in Code was not told', { error }));
      },
    });
    // ------------------------------------------ what waits to be taken home

    const places = ctx.service('work');
    /** Threads whose work came back to the agent that asked for it, kept until one moves. */
    let handed: ReadonlyMap<string, CodeWork> | null = null;
    /** Neither the agent nor a plan that runs goes on with them: they are the person's. */
    const handedNow = (): ReadonlyMap<string, CodeWork> => {
      handed ??= new Map(
        workStore
          .answered()
          .filter(({ goalId }) => goalId === null || runner.get(goalId)?.state !== 'running')
          .map((work) => [work.threadId as string, work]),
      );
      return handed;
    };
    /** Which threads are the person's changed: each says it, and git is asked where it stands. */
    const moreHanded = (): void => {
      const before = handed ?? new Map<string, CodeWork>();
      handed = null;
      const now = handedNow();
      const fresh = [...now.keys()].filter((id) => !before.has(id));
      for (const id of [...before.keys()].filter((id) => !now.has(id)).concat(fresh)) {
        places.tell(id);
      }
      if (fresh.length > 0) places.read(fresh);
      plans.attentionMoved();
    };
    const states = new Map<string, Goal['state']>();
    const runner: GoalRunner = new GoalRunner({
      clock: realClock,
      log: ctx.log.child('plans'),
      store: new GoalStore(ctx.db),
      team: plans.team,
      works,
      sessions,
      atOnce: () => ctx.settings.get('goals.atOnce'),
      mayTake: () => places.mayTake(),
      passed: () => places.listsGo(),
      mayStart: (agentId, projectId) =>
        access.get(agentId).projects.some((entry) => entry.projectId === projectId),
      codeTool,
      widerThan,
      project,
      changed: (goal) => {
        ctx.emit('changed', goal);
        // Its threads are the person's once it is over, and the chief's again when it goes on.
        if (states.get(goal.id) === goal.state) return;
        states.set(goal.id, goal.state);
        moreHanded();
      },
      removed: (id) => {
        states.delete(id);
        ctx.emit('removed', { id });
      },
      asksToAllow: (goal, _projectId, name) => {
        const chief = agents.get(goal.agentId);
        if (chief === null) return;
        void ctx
          .service('notify')
          .notify({
            title: chief.name,
            body: words().asksToStart(chief.name, name),
            agentId: chief.id,
            threadId: goal.threadId,
            urgency: 'high',
          })
          .catch(() => undefined);
      },
      asksChanged: () => plans.attentionMoved(),
    });

    // What waits for the person in a plan is the chief's to say: a project to allow, and what a
    // thread of Code asks. What an agent asks is already said for that agent.
    plans.addAttention(() => [
      ...runner.owed().flatMap((goal) =>
        goal.needs.map(
          (need, index): AttentionItem => ({
            key: `decide:${goal.id}:${need}`,
            kind: 'decide',
            agentId: goal.agentId,
            threadId: goal.threadId,
            itemId: goal.wordItemId ?? goal.itemId,
            subjectId: `${goal.id}:${index}`,
            since: goal.endedAt ?? goal.updatedAt,
            text: need,
          }),
        ),
      ),
      ...[...handedNow().values()].flatMap((work): AttentionItem[] =>
        work.threadId !== null &&
        agents.get(work.agentId) !== null &&
        places.isTheirs(work.threadId)
          ? [
              {
                key: `ready:${work.threadId}`,
                kind: 'ready',
                agentId: work.agentId,
                threadId: work.threadId,
                itemId: null,
                subjectId: work.threadId,
                since: work.updatedAt,
                text: words().ready(work.title, work.projectName),
              },
            ]
          : [],
      ),
      ...runner.waiting().flatMap((goal): AttentionItem[] => [
        ...goal.asks.map((ask) => ({
          key: `approval:${goal.id}:${ask.projectId}`,
          kind: 'approval' as const,
          agentId: goal.agentId,
          threadId: goal.threadId,
          itemId: goal.itemId,
          subjectId: `${goal.id}:${ask.projectId}`,
          since: goal.createdAt,
          text: words().asksToStart(agents.get(goal.agentId)?.name ?? '', ask.name),
        })),
        ...goal.tasks.flatMap((task) =>
          task.owner.kind === 'code' && task.hold?.kind === 'person'
            ? [
                {
                  key: `approval:${goal.id}:${task.number}`,
                  kind: task.hold.verb === 'answer' ? ('question' as const) : ('approval' as const),
                  agentId: goal.agentId,
                  threadId: goal.threadId,
                  itemId: goal.itemId,
                  subjectId: `${goal.id}:${task.number}`,
                  since: task.startedAt ?? goal.createdAt,
                  text: task.hold.text ?? task.title,
                },
              ]
            : [],
        ),
      ]),
    ]);
    plans.onToolsChange(() => {
      runner.toolsChanged();
      works.toolsChanged();
    });
    offs.push(sessions.addTurnNote?.((thread) => runner.noteFor(thread.id)) ?? (() => undefined));
    plans.setLines((agentId) => runner.linesFor(agentId));

    // --------------------------------------------------------------- tools

    const chiefOf = (agentId: string): Agent => {
      const agent = agents.get(agentId);
      if (agent?.primary !== true) throw new GoalError('Only the chief of staff plans');
      return agent;
    };
    const toolHost: GoalToolHost = {
      owner: async (agentId, who, named): Promise<TaskOwner> => {
        const wanted = who.trim().toLowerCase();
        if (wanted === 'code' || (wanted === '' && named !== null)) {
          const asks = agents.get(agentId);
          if (asks === null || !mayUseCode(asks)) {
            throw new GoalError('The person has not let you work in Code');
          }
          const found = await findProject(named ?? '');
          return { kind: 'code', projectId: found.id, name: found.name };
        }
        const others = agents.list().filter((agent) => agent.id !== agentId);
        const agent = others.find(
          (entry) => entry.id === who || entry.name.trim().toLowerCase() === wanted,
        );
        if (agent === undefined) {
          const names = others.map((entry) => entry.name).join(', ');
          throw new GoalError(
            `No agent called ${who === '' ? '(empty)' : who}. ${names === '' ? 'There are no other agents: create one, or use Code' : `There are: ${names}, or Code with a project`}.`,
          );
        }
        return { kind: 'agent', agentId: agent.id, name: agent.name };
      },
      plan: async (agentId, threadId, input) =>
        runner.plan(chiefOf(agentId), threadId, {
          ...input,
          level: await plans.team.levelNow(agentId, threadId),
        }),
      change: async (agentId, threadId, input) =>
        runner.change(chiefOf(agentId), {
          ...input,
          level: await plans.team.levelNow(agentId, threadId),
        }),
      stop: (agentId) => runner.stopFor(chiefOf(agentId)),
      workInCode: async (input, context) => {
        const agent = agents.get(input.agentId);
        if (agent === null || !mayUseCode(agent)) {
          throw new ToolError('The person has not let you work in Code');
        }
        if (input.task === '') throw new ToolError('Say what to do');
        const found = await findProject(input.project);
        if (workStore.startedSince(agent.id, Date.now() - 3_600_000) >= CODE_PER_HOUR) {
          throw new ToolError(
            `You started ${CODE_PER_HOUR} threads in the last hour; wait for them before starting more`,
          );
        }
        if (!access.get(agent.id).projects.some((entry) => entry.projectId === found.id)) {
          if (context.requestApproval === null) {
            throw new ToolError('The person has to allow this, and nobody can be asked right now', {
              denied: true,
            });
          }
          // One yes covers the project from then on: the card says so.
          await context.requestApproval(
            {
              title: words().startIn(found.name),
              detail: input.task,
              origin: null,
              key: `code ${found.id}`,
              repeatable: true,
            },
            context.signal,
          );
          allow(agent.id, found.id);
        }
        // Never looser than the turn that asks for it.
        const level = await plans.team.levelNow(agent.id, input.threadId);
        const title = input.title === '' ? firstWords(input.task) : input.title;
        const common = {
          agentId: agent.id,
          agentName: agent.name,
          goalId: null,
          task: null,
          fromThreadId: input.threadId,
          said: input.task,
          text: codeTaskForModel({
            goal: '',
            task: input.task,
            done: '',
            chief: agent.name,
            from: [],
            words: [],
            again: null,
            goesOn: false,
            pullRequest: input.pullRequest,
          }),
        };
        const last = input.followUp ? workStore.lastOf(agent.id, found.id, input.threadId) : null;
        if (last?.threadId != null && sessions.thread({ id: last.threadId }) !== null) {
          if (works.isOpen(last))
            throw new ToolError('That thread still works; wait for its result');
          if (await widerThan(last.threadId, agent, level)) {
            throw new ToolError(
              'The person gave that thread more access than you have: only they go on with it',
            );
          }
          await works.again(last.threadId, common);
          return `The thread "${last.title}" goes on in ${found.name}. Its result arrives as your next message; do not wait or poll.`;
        }
        const work = await works.begin({
          ...common,
          project: { id: found.id, name: found.name },
          title,
          tool: await codeTool(agent, level),
        });
        if (work.threadId !== null) {
          sessions.note(input.threadId, {
            level: 'info',
            code: 'codeWork',
            text: title,
            resetsAt: null,
            subject: { kind: 'codeWork', id: work.threadId },
          });
        }
        return `A thread of Code is on "${title}" in ${found.name}. Its result arrives as your next message; do not wait or poll.`;
      },
    };
    offs.push(tools.register(planToolset(toolHost)));
    offs.push(tools.register(codeToolset(toolHost)));
    plans.addTools((agent) => {
      const names = codeProjects().map((entry) => entry.name);
      const projects = mayUseCode(agent) ? names.slice(0, 12) : [];
      // The chief hands work to Code as a task of a plan; any other agent has a tool for it.
      if (agent.primary) return agent.tools.agents ? { plan: { projects } } : {};
      return projects.length === 0 ? {} : { code: { projects } };
    });

    // -------------------------------------------------------------- events

    offs.push(
      ctx.settings.subscribe(({ key }) => {
        if (key === 'goals.atOnce' || key === 'work.together') runner.toolsChanged();
      }),
    );
    offs.push(ctx.listen('agents.delegationChanged', (task) => runner.delegationChanged(task)));
    offs.push(ctx.listen('agents.statusChanged', (status) => runner.statusChanged(status)));
    offs.push(
      agents.subscribe(({ id, agent }) => {
        if (agent === null) access.forgetAgent(id);
        runner.agentChanged(id, agent);
      }),
    );
    // Merged, sent, or read again by git: whether it still waits to be taken home.
    offs.push(
      ctx.listen('work.changed', ({ threadId }) => {
        if (handedNow().has(threadId)) plans.attentionMoved();
      }),
    );
    offs.push(code.onTurn((event) => works.onTurn(event)));
    offs.push(
      ctx.listen('checks.changed', ({ threadId, turnId }) => works.onChecks(threadId, turnId)),
    );
    offs.push(
      ctx.listen('code.workspaceChanged', (workspace) => {
        works.onWorkspace(workspace);
        if (handedNow().has(workspace.threadId)) plans.attentionMoved();
      }),
    );
    offs.push(
      sessions.subscribe((event) => {
        if (event.type === 'turnEnded') runner.turnEnded(event.outcome.threadId);
        else if (event.type === 'itemsChanged') {
          if (!runner.owesIn(event.threadId)) return;
          // The person's own words, not what the app or another agent sends there.
          const said = event.ops.find(
            (op) => op.op === 'add' && op.item.kind === 'user' && (op.item.origin ?? null) === null,
          );
          if (said?.op === 'add') runner.personWrote(event.threadId, said.item.at);
        } else if (event.type === 'threadRemoved') {
          runner.personWrote(event.threadId, Number.POSITIVE_INFINITY);
          if (handedNow().has(event.threadId)) moreHanded();
        } else if (event.type === 'threadChanged' && handedNow().has(event.thread.id)) {
          plans.attentionMoved();
        }
      }),
    );
    runner.start();
    works.start();
    // Every place taken is known now: lists may start theirs.
    places.share({
      claim: () => ({ atWork: runner.threadsAtWork(), wants: runner.wantsPlace() }),
      freed: () => runner.toolsChanged(),
      handed: (threadId) => handedNow().has(threadId),
    });
    ctx.afterLaunch(() => {
      const ids = [...handedNow().keys()];
      if (ids.length > 0) places.read(ids);
    });
    ctx.onShutdown(() => {
      for (const off of offs.splice(0)) off();
      runner.stop();
      works.stop();
    });

    // --------------------------------------------------------------- teams

    const teamFacts = async () => {
      const hosting = service('hosting');
      return {
        projects: await projects.list(),
        hosted: hosting?.connection().state === 'connected',
        apps: plans.apps(),
      };
    };
    const teamWords = () => teamStrings[ctx.settings.get('general.language')];

    const goalId = (params: unknown): string => idSegment(record(params).goalId, 'goalId');
    const agentId = (params: unknown): string => {
      const id = idSegment(record(params).agentId, 'agentId');
      if (agents.get(id) === null) throw new RpcError('goals.not_found', 'That agent is gone');
      return id;
    };

    return {
      list: (): readonly Goal[] => runner.list(PLANS_SHOWN),
      change: (params) =>
        guard(() =>
          runner.personChanges(
            goalId(params),
            taskNumber(record(params).task),
            changeOf(record(params).change),
          ),
        ),
      add: (params) =>
        guard(() =>
          runner.personAdds(
            goalId(params),
            text(record(params).text, 'text', GOAL_LIMITS.text),
            ownerChoice(record(params).to),
          ),
        ),
      stop: (params) => guard(() => runner.stopGoal(goalId(params))),
      settle: (params) =>
        guard(() => runner.settle(goalId(params), text(record(params).need, 'need', 400))),
      readAgain: (params) => guard(() => runner.readAgain(goalId(params))),
      allow: (params) =>
        guard(() => {
          const p = record(params);
          const goal = runner.get(goalId(params));
          if (goal === null) throw new GoalError('That plan is gone', 'goals.not_found');
          const projectId = idSegment(p.projectId, 'projectId');
          if (p.yes === true) allow(goal.agentId, projectId);
          return runner.answered(goal.id, projectId, p.yes === true);
        }),

      startedInCode: () => workStore.started().map(viewWork),
      codeAccess: (params) => codeAccess(agentId(params)),
      setCodeAccess: (params) =>
        guard(() => {
          const p = record(params);
          const id = agentId(params);
          if (typeof p.on === 'boolean') access.setOn(id, p.on);
          if (p.project !== undefined) {
            const given = record(p.project, 'project');
            const projectId = idSegment(given.projectId, 'projectId');
            if (given.allowed === true) allow(id, projectId);
            else access.disallow(id, projectId);
          }
          if (p.tool === null) access.setTool(id, null);
          else if (p.tool !== undefined) {
            const tool = record(p.tool, 'tool');
            access.setTool(id, {
              providerId: v.id(tool.providerId, 'providerId'),
              controls: v.stringMap(tool.controls ?? {}, 'controls'),
            });
          }
          // Its next session is told of the tool, or no longer is.
          if (typeof p.on === 'boolean') plans.toolsChanged(id);
          return accessMoved(id);
        }),

      teams: async () => readyTeams(await teamFacts(), teamWords()),
      startTeam: async (params) => {
        const p = record(params);
        const providerId = v.id(p.providerId, 'providerId');
        const controls = v.stringMap(p.controls ?? {}, 'controls');
        const drafts = draftsOf(teamId(p.id), await teamFacts(), teamWords(), {
          projectId:
            p.projectId === null || p.projectId === undefined
              ? null
              : idSegment(p.projectId, 'projectId'),
          providerId,
          controls,
        });
        if (drafts.length === 0)
          throw new RpcError('goals.refused', 'That team has nothing to work with');
        const chief =
          agents.list().find((agent) => agent.primary) ??
          (await plans.createChief({ providerId, controls, name: null, briefing: null }));
        const agentIds: string[] = [];
        for (const { draft, apps } of drafts) {
          // One of that name is the one meant: a team started twice is one team.
          const there = agents
            .list()
            .find((agent) => agent.name.toLowerCase() === draft.name.toLowerCase());
          const agent = there ?? (await plans.create(draft));
          for (const app of apps) plans.grantApp(app, agent.id);
          agentIds.push(agent.id);
        }
        return { chiefId: chief.id, agentIds };
      },
    };
  },
});
