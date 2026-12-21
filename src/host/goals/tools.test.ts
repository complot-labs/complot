import { describe, expect, it } from 'vitest';
import type { ConnectedApp } from '../../shared/agents';
import type { TaskOwner } from '../../shared/goals';
import type { Project } from '../../shared/projects';
import type { ToolCallContext } from '../tools/types';
import { teamStrings } from './strings';
import type { TaskDraft } from './tasks';
import { draftsOf, readyTeams } from './teams';
import { codeToolset, type GoalToolHost, planToolset } from './tools';

const context = {
  grant: { agentId: 'vera', threadId: 'main' },
  options: {},
  requestApproval: null,
  signal: new AbortController().signal,
} as unknown as ToolCallContext<never>;

function host() {
  const planned: { goal: string; add: boolean; tasks: readonly TaskDraft[] }[] = [];
  const changed: unknown[] = [];
  const given: GoalToolHost = {
    owner: async (_agent, who, project): Promise<TaskOwner> => {
      if (who === 'Nobody')
        throw Object.assign(new Error('No agent called Nobody'), { name: 'GoalError' });
      return who === 'Code'
        ? { kind: 'code', projectId: project ?? '', name: project ?? '' }
        : { kind: 'agent', agentId: who.toLowerCase(), name: who };
    },
    plan: async (_agent, _thread, input) => {
      planned.push(input);
      return 'runs';
    },
    change: async (_agent, _thread, input) => {
      changed.push(input);
      return 'changed';
    },
    stop: async () => 'stopped',
    workInCode: async () => 'started',
  };
  return { changed, given, planned };
}

describe('the chief’s tools', () => {
  it('reads a plan as the model writes it', async () => {
    const h = host();
    const [plan] = planToolset(h.given).tools;
    await plan?.run(
      {
        goal: 'Sale',
        tasks: [
          { title: 'Find', task: 'Find it', done: 'Found', who: 'Scout', or: 'Kai' },
          {
            title: 'Build',
            task: 'Build it',
            done: 'Checks pass',
            who: 'Code',
            project: 'shop',
            after: [1],
            pull_request: true,
          },
        ],
      },
      context,
    );
    expect(h.planned[0]?.tasks).toEqual([
      {
        title: 'Find',
        task: 'Find it',
        done: 'Found',
        owner: { kind: 'agent', agentId: 'scout', name: 'Scout' },
        others: [{ kind: 'agent', agentId: 'kai', name: 'Kai' }],
        after: [],
        readAtEnd: false,
        pullRequest: false,
      },
      {
        title: 'Build',
        task: 'Build it',
        done: 'Checks pass',
        owner: { kind: 'code', projectId: 'shop', name: 'shop' },
        others: [],
        after: [1],
        readAtEnd: false,
        pullRequest: true,
      },
    ]);
  });

  it('answers a refusal in words the model can act on', async () => {
    const [plan] = planToolset(host().given).tools;
    await expect(
      plan?.run(
        { goal: 'x', tasks: [{ title: 'a', task: 'b', done: 'c', who: 'Nobody' }] },
        context,
      ),
    ).rejects.toThrow('No agent called Nobody');
  });

  it('costs few words: they are sent with every turn', () => {
    const size = [...planToolset(host().given).tools, ...codeToolset(host().given).tools].reduce(
      (sum, tool) => sum + JSON.stringify([tool.name, tool.description, tool.inputSchema]).length,
      0,
    );
    expect(size).toBeLessThan(4200);
  });
});

describe('ready teams', () => {
  const w = teamStrings.en;
  const project = (name: string, more: Partial<Project> = {}): Project =>
    ({
      id: name,
      name,
      path: `C:/x/${name}`,
      exists: true,
      createdAt: 1,
      lastOpenedAt: null,
      git: { isRepository: true, repo: null },
      ...more,
    }) as unknown as Project;
  const app = (service: string, state = 'connected'): ConnectedApp =>
    ({
      id: `app-${service}`,
      name: service,
      transport: { kind: 'account', service },
      signIn: { state },
      grants: [],
    }) as unknown as ConnectedApp;
  const ids = (facts: Parameters<typeof readyTeams>[0]) =>
    readyTeams(facts, w).map((team) => team.id);

  it('offers only what there is something to work with', () => {
    expect(ids({ projects: [], hosted: true, apps: [] })).toEqual(['research']);
    expect(ids({ projects: [project('shop')], hosted: true, apps: [] })).toEqual([
      'ship',
      'research',
    ]);
    const hosted = project('shop', {
      git: { isRepository: true, repo: { host: 'github', owner: 'a', name: 'b' } } as never,
    });
    expect(ids({ projects: [hosted], hosted: false, apps: [] })).not.toContain('repository');
    expect(ids({ projects: [hosted], hosted: true, apps: [] })).toContain('repository');
    expect(ids({ projects: [], hosted: false, apps: [app('gmail', 'lapsed')] })).toEqual([
      'research',
    ]);
  });

  it('gives a team the app it needs and nothing else', () => {
    const facts = { projects: [], hosted: false, apps: [app('gmail'), app('stripe')] };
    expect(ids(facts)).toEqual(['research', 'inbox']);
    const drafts = draftsOf('inbox', facts, w, {
      projectId: null,
      providerId: 'demo',
      controls: {},
    });
    expect(drafts.map((entry) => entry.apps)).toEqual([['app-gmail']]);
  });
});
