/**
 * What a plan and work in Code look like to a model. `plan` is the chief of staff's: a change to
 * a project's code is a task of a plan, even alone, so the chief needs no other tool for it.
 * `code` is for an agent the person let work in Code. Their words are sent with every turn, within
 * the budget of `agents/spend.test.ts`.
 */
import { GOAL_LIMITS, type TaskOwner } from '../../shared/goals';
import type {
  ObjectSchema,
  PropertySchema,
  ToolCallContext,
  ToolDefinition,
  ToolResult,
  ToolsetDefinition,
} from '../tools/types';
import { ToolError } from '../tools/types';
import type { TaskDraft } from './tasks';

export interface GoalToolHost {
  /** An owner the chief named: an agent, or `Code` with a project. Throws with who there is. */
  owner(agentId: string, who: string, project: string | null): Promise<TaskOwner>;
  plan(
    agentId: string,
    threadId: string,
    input: { readonly goal: string; readonly add: boolean; readonly tasks: readonly TaskDraft[] },
  ): Promise<string>;
  change(
    agentId: string,
    threadId: string,
    input: {
      readonly number: number;
      readonly to: 'send_back' | 'give_to' | 'skip';
      readonly text: string;
      readonly owner: TaskOwner | null;
    },
  ): Promise<string>;
  /** Ends the chief's plan that runs. */
  stop(agentId: string): Promise<string>;
  /** Starts (or goes on with) a thread of Code for an agent, once the person allowed the project. */
  workInCode(
    input: {
      readonly agentId: string;
      readonly threadId: string;
      readonly project: string;
      readonly title: string;
      readonly task: string;
      readonly pullRequest: boolean;
      readonly followUp: boolean;
    },
    context: Pick<ToolCallContext<unknown>, 'requestApproval' | 'signal'>,
  ): Promise<string>;
}

type Input = Readonly<Record<string, unknown>>;

const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

function caller(context: ToolCallContext<unknown>): { agentId: string; threadId: string } {
  const { agentId, threadId } = context.grant;
  if (agentId === null || threadId === null) {
    throw new ToolError('These tools belong to an agent’s conversation');
  }
  return { agentId, threadId };
}

/** The domain's refusals are messages the model can act on. */
async function said(work: () => Promise<string> | string): Promise<ToolResult | string> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ToolError) throw error;
    if (error instanceof Error && (error.name === 'GoalError' || error.name === 'RpcError')) {
      throw new ToolError(error.message);
    }
    throw error;
  }
}

const text = (maxLength: number, description?: string): PropertySchema => ({
  type: 'string',
  maxLength,
  ...(description === undefined ? {} : { description }),
});

const taskSchema: ObjectSchema = {
  type: 'object',
  properties: {
    title: text(GOAL_LIMITS.title),
    task: text(GOAL_LIMITS.text, 'All its owner needs: it sees nothing else'),
    done: text(GOAL_LIMITS.done, 'What must be true for it to count'),
    who: text(80, 'An agent’s name, or Code'),
    or: text(80, 'Who else can do it'),
    project: text(200, 'For Code'),
    pull_request: { type: 'boolean', description: 'For Code: open one' },
    after: {
      type: 'array',
      description: 'Numbers of the tasks it needs, from 1',
      items: { type: 'integer', minimum: 1, maximum: GOAL_LIMITS.tasks },
      maxItems: GOAL_LIMITS.tasks,
    },
    read_at_end: { type: 'boolean', description: 'What needs it does not wait for you' },
  },
  required: ['title', 'task', 'done', 'who'],
  additionalProperties: false,
};

/** What a session is told it can work in. */
export interface ProjectOptions {
  readonly projects: readonly string[];
}

function parseProjects(raw: unknown): ProjectOptions {
  const projects = (raw as { projects?: unknown } | null | undefined)?.projects;
  return {
    projects: Array.isArray(projects)
      ? projects.filter((name): name is string => typeof name === 'string')
      : [],
  };
}

const PLAN =
  'Hand the app a goal as tasks: it runs at once what needs nothing, the rest in order, tries a failed one again, and wakes you to check, to decide and at the end.';

export function planToolset(host: GoalToolHost): ToolsetDefinition<ProjectOptions> {
  const plan: ToolDefinition<ProjectOptions> = {
    name: 'plan',
    description: PLAN,
    describeFor: ({ projects }) =>
      projects.length === 0
        ? PLAN
        : `${PLAN} A change to a project’s code is for Code, one task per pull request. Projects: ${projects.join(', ')}.`,
    inputSchema: {
      type: 'object',
      properties: {
        goal: text(GOAL_LIMITS.title),
        tasks: { type: 'array', items: taskSchema, maxItems: GOAL_LIMITS.tasks },
        add: { type: 'boolean', description: 'To the plan that runs' },
      },
      required: ['goal', 'tasks'],
      additionalProperties: false,
    },
    run: (input, context) =>
      said(async () => {
        const { agentId, threadId } = caller(context);
        const raw = (Array.isArray(input.tasks) ? input.tasks : []) as readonly Input[];
        const tasks: TaskDraft[] = [];
        for (const [index, task] of raw.entries()) {
          const project = str(task.project) === '' ? null : str(task.project);
          const or = str(task.or);
          if (str(task.title) === '' || str(task.task) === '') {
            throw new ToolError(`Task ${index + 1} needs a title and what to do`);
          }
          tasks.push({
            title: str(task.title),
            task: str(task.task),
            done: str(task.done),
            owner: await host.owner(agentId, str(task.who), project),
            others: or === '' ? [] : [await host.owner(agentId, or, project)],
            after: (Array.isArray(task.after) ? task.after : []) as number[],
            readAtEnd: task.read_at_end === true,
            pullRequest: task.pull_request === true,
          });
        }
        return host.plan(agentId, threadId, {
          goal: str(input.goal),
          add: input.add === true,
          tasks,
        });
      }),
  };
  const change: ToolDefinition<ProjectOptions> = {
    name: 'change_plan',
    description:
      'Change a task of your plan. send_back: text says what to fix. give_to: who takes it. skip: the rest goes on without it. stop_plan: when the person asks.',
    inputSchema: {
      type: 'object',
      properties: {
        task: { type: 'integer', minimum: 1, maximum: GOAL_LIMITS.tasks },
        do: { type: 'string', enum: ['send_back', 'give_to', 'skip', 'stop_plan'] },
        text: text(GOAL_LIMITS.word),
        who: text(80),
        project: text(200),
      },
      required: ['do'],
      additionalProperties: false,
    },
    run: (input, context) =>
      said(async () => {
        const { agentId, threadId } = caller(context);
        if (input.do === 'stop_plan') return host.stop(agentId);
        if (typeof input.task !== 'number') throw new ToolError('Say which task, by its number');
        const who = str(input.who);
        return host.change(agentId, threadId, {
          number: input.task,
          to: input.do as 'send_back' | 'give_to' | 'skip',
          text: str(input.text),
          owner:
            who === ''
              ? null
              : await host.owner(
                  agentId,
                  who,
                  str(input.project) === '' ? null : str(input.project),
                ),
        });
      }),
  };
  return {
    id: 'plan',
    parseOptions: parseProjects,
    tools: [plan, change],
  };
}

export function codeToolset(host: GoalToolHost): ToolsetDefinition<ProjectOptions> {
  const describe = (options: ProjectOptions): string =>
    `Hand a change to a project’s code to a thread of Code, on a branch of its own, while you go on. What it made arrives as your next message: do not wait or poll. One call per piece of work.${
      options.projects.length === 0 ? '' : ` Projects: ${options.projects.join(', ')}.`
    }`;
  return {
    id: 'code',
    parseOptions: parseProjects,
    tools: [
      {
        name: 'work_in_code',
        description: describe({ projects: [] }),
        describeFor: describe,
        inputSchema: {
          type: 'object',
          properties: {
            project: text(200),
            title: text(GOAL_LIMITS.title),
            task: text(GOAL_LIMITS.text, 'All it needs: it sees nothing else'),
            pull_request: { type: 'boolean', description: 'Open one when it is done' },
            follow_up: {
              type: 'boolean',
              description: 'In the thread you last started there',
            },
          },
          required: ['project', 'task'],
          additionalProperties: false,
        },
        run: (input, context) =>
          said(() => {
            const { agentId, threadId } = caller(context);
            return host.workInCode(
              {
                agentId,
                threadId,
                project: str(input.project),
                title: str(input.title),
                task: str(input.task),
                pullRequest: input.pull_request === true,
                followUp: input.follow_up === true,
              },
              context,
            );
          }),
      },
    ],
  };
}
