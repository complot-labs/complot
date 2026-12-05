import type { Memory, MemoryKind, Routine, RoutineSchedule } from '../../shared/agents';
import { MEMORY_KINDS } from '../../shared/agents';
import type {
  ObjectSchema,
  ToolCallContext,
  ToolDefinition,
  ToolResult,
  ToolsetDefinition,
} from '../tools/types';
import { ToolError } from '../tools/types';
import type { AskResult } from './questions';

/** Options every agent toolset takes: how long a waiting call holds before it returns. */
export interface WaitOptions {
  /** Kept well under a coding tool's own call timeout (60 s by default). */
  readonly waitMs: number;
}

export const DEFAULT_WAIT_MS = 45_000;

export function parseWaitOptions(raw: unknown): WaitOptions {
  if (raw === undefined || raw === null) return { waitMs: DEFAULT_WAIT_MS };
  const waitMs = (raw as { waitMs?: unknown }).waitMs ?? DEFAULT_WAIT_MS;
  if (typeof waitMs !== 'number' || !Number.isFinite(waitMs) || waitMs < 0 || waitMs > 55_000) {
    throw new Error('waitMs must be 0–55000');
  }
  return { waitMs };
}

export interface RoutineInput {
  readonly name: string;
  readonly instruction: string;
  readonly schedule: RoutineSchedule | null;
  readonly timeZone: string | null;
  readonly ownConversation: boolean | null;
}

/** What the agent toolsets ask of the agents domain. Every call names the calling agent. */
export interface AgentToolHost {
  remember(
    agentId: string,
    threadId: string | null,
    text: string,
    kind: MemoryKind,
  ): { readonly memory: Memory; readonly already: boolean };
  recall(agentId: string, query: string, limit: number): readonly Memory[];
  forget(agentId: string, threadId: string | null, id: string): Memory | null;

  ask(input: {
    readonly agentId: string;
    readonly threadId: string;
    readonly text: string;
    readonly options: readonly string[];
    readonly allowText: boolean;
    readonly waitMs: number;
    readonly signal: AbortSignal;
  }): Promise<AskResult>;
  notify(agentId: string, threadId: string | null, text: string): Promise<'sent' | 'off' | 'none'>;

  routines(agentId: string): readonly Routine[];
  describe(routine: Routine): string;
  createRoutine(
    agentId: string,
    threadId: string | null,
    input: RoutineInput,
    signal: AbortSignal,
  ): Promise<Routine>;
  updateRoutine(
    agentId: string,
    threadId: string | null,
    id: string,
    input: Partial<RoutineInput>,
    signal: AbortSignal,
  ): Promise<Routine>;
  pauseRoutine(agentId: string, id: string, paused: boolean): Routine;
  deleteRoutine(agentId: string, id: string): void;

  agents(agentId: string): readonly {
    readonly id: string;
    readonly name: string;
    readonly role: string;
    readonly busy: boolean;
    readonly paused: boolean;
  }[];
  sendMessage(input: {
    readonly agentId: string;
    readonly threadId: string | null;
    readonly to: string;
    readonly text: string;
    readonly waitMs: number;
    readonly signal: AbortSignal;
  }): Promise<string>;
  createAgent(
    agentId: string,
    threadId: string | null,
    input: { readonly name: string; readonly role: string; readonly instructions: string },
    signal: AbortSignal,
  ): Promise<{ readonly id: string; readonly name: string }>;
}

type Context = ToolCallContext<WaitOptions>;
type Input = Readonly<Record<string, unknown>>;

function caller(context: Context): { agentId: string; threadId: string | null } {
  const agentId = context.grant.agentId;
  if (agentId === null) throw new ToolError('These tools belong to an agent session');
  return { agentId, threadId: context.grant.threadId };
}

function thread(context: Context): string {
  const threadId = context.grant.threadId;
  if (threadId === null) throw new ToolError('This tool works inside a conversation');
  return threadId;
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const opt = (value: unknown): string | null => (typeof value === 'string' ? value : null);

function tool(
  name: string,
  description: string,
  inputSchema: ObjectSchema,
  run: (input: Input, context: Context) => Promise<ToolResult | string> | ToolResult | string,
  annotations?: ToolDefinition<WaitOptions>['annotations'],
): ToolDefinition<WaitOptions> {
  return {
    name,
    description,
    inputSchema,
    ...(annotations === undefined ? {} : { annotations }),
    run: async (input, context) => {
      try {
        return await run(input, context);
      } catch (error) {
        // The domain's refusals are messages the model can act on.
        if (error instanceof Error && error.name === 'AgentsError') {
          const code = (error as Error & { code?: string }).code;
          throw new ToolError(error.message, { denied: code === 'agents.denied' });
        }
        throw error;
      }
    },
  };
}

const noInput: ObjectSchema = { type: 'object', properties: {}, additionalProperties: false };

const scheduleSchema: ObjectSchema = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['once', 'interval', 'daily', 'weekly', 'monthly', 'cron'] },
    at: {
      type: 'string',
      description: 'once: local date and time, YYYY-MM-DDTHH:mm',
      maxLength: 16,
    },
    every: {
      type: 'integer',
      description: 'interval: how many units (minutes ≥ 5, hours ≥ 1)',
      minimum: 1,
      maximum: 10080,
    },
    unit: { type: 'string', enum: ['minutes', 'hours'] },
    from: {
      type: 'string',
      description: 'interval: allowed hours start, HH:mm (with to)',
      maxLength: 5,
    },
    to: {
      type: 'string',
      description: 'interval: allowed hours end, HH:mm (with from)',
      maxLength: 5,
    },
    days: {
      type: 'array',
      description: 'weekly, or interval allowed days: 0 Sunday … 6 Saturday',
      items: { type: 'integer', minimum: 0, maximum: 6 },
      maxItems: 7,
    },
    time: { type: 'string', description: 'daily, weekly, monthly: local time HH:mm', maxLength: 5 },
    day: {
      type: 'integer',
      description: 'monthly: day of the month 1–31',
      minimum: 1,
      maximum: 31,
    },
    expression: { type: 'string', description: 'cron: five fields or @daily…', maxLength: 120 },
  },
  required: ['kind'],
  additionalProperties: false,
};

function scheduleOf(raw: unknown): RoutineSchedule | null {
  if (raw === undefined || raw === null) return null;
  const s = raw as Record<string, unknown>;
  // Fill what the model may leave out, so the schedule parser sees a full shape.
  if (s.kind === 'interval') {
    return { from: null, to: null, days: null, ...s } as unknown as RoutineSchedule;
  }
  return s as unknown as RoutineSchedule;
}

function routineLine(host: AgentToolHost, routine: Routine): string {
  const state = routine.active ? 'active' : `paused (${routine.pausedReason ?? 'person'})`;
  const next =
    routine.nextRunAt === null ? '' : `, next ${new Date(routine.nextRunAt).toISOString()}`;
  return `- [${routine.id}] ${routine.name}: ${host.describe(routine)}; ${state}${next}`;
}

export function memoryToolset(host: AgentToolHost): ToolsetDefinition<WaitOptions> {
  return {
    id: 'memory',
    instructions: 'Your memory across conversations: remember, recall, forget.',
    parseOptions: parseWaitOptions,
    tools: [
      tool(
        'remember',
        'Keep one short fact, preference of the person, or lesson for later conversations. Never secrets.',
        {
          type: 'object',
          properties: {
            text: { type: 'string', description: 'One sentence.', maxLength: 1000 },
            kind: { type: 'string', enum: [...MEMORY_KINDS] },
          },
          required: ['text'],
          additionalProperties: false,
        },
        (input, context) => {
          const { agentId, threadId } = caller(context);
          const kind = (opt(input.kind) ?? 'fact') as MemoryKind;
          const result = host.remember(agentId, threadId, str(input.text), kind);
          return {
            content: [
              {
                type: 'text',
                text: result.already
                  ? `Already remembered [${result.memory.id}].`
                  : `Remembered [${result.memory.id}].`,
              },
            ],
            target: result.memory.kind,
          };
        },
      ),
      tool(
        'recall',
        'Search what you remember. Words match by prefix; the best matches come first.',
        {
          type: 'object',
          properties: {
            query: { type: 'string', maxLength: 500 },
            limit: { type: 'integer', minimum: 1, maximum: 50 },
          },
          required: ['query'],
          additionalProperties: false,
        },
        (input, context) => {
          const { agentId } = caller(context);
          const limit = typeof input.limit === 'number' ? input.limit : 10;
          const found = host.recall(agentId, str(input.query), limit);
          if (found.length === 0) return 'Nothing remembered matches.';
          return found.map((m) => `[${m.id}] (${m.kind}) ${m.text}`).join('\n');
        },
        { readOnlyHint: true },
      ),
      tool(
        'forget',
        'Remove a remembered fact that turned out wrong, by its id from recall.',
        {
          type: 'object',
          properties: { id: { type: 'string', maxLength: 64 } },
          required: ['id'],
          additionalProperties: false,
        },
        (input, context) => {
          const { agentId, threadId } = caller(context);
          const removed = host.forget(agentId, threadId, str(input.id));
          if (removed === null)
            throw new ToolError(`Nothing remembered has the id ${str(input.id)}`);
          return 'Forgotten.';
        },
        { destructiveHint: true },
      ),
    ],
  };
}

export function personToolset(host: AgentToolHost): ToolsetDefinition<WaitOptions> {
  return {
    id: 'person',
    instructions: 'Reach the person: ask waits for their answer; notify tells them something.',
    parseOptions: parseWaitOptions,
    tools: [
      tool(
        'ask',
        'Ask the person and wait for the answer. If they have not answered when this returns, end your turn: their answer arrives as your next message.',
        {
          type: 'object',
          properties: {
            question: { type: 'string', maxLength: 2000 },
            options: {
              type: 'array',
              description: 'Choices to offer, in order. Leave out for a free answer.',
              items: { type: 'string', maxLength: 200 },
              maxItems: 8,
            },
            allow_text: {
              type: 'boolean',
              description: 'With options: the person may also type their own answer.',
            },
          },
          required: ['question'],
          additionalProperties: false,
        },
        async (input, context) => {
          const { agentId } = caller(context);
          const result = await host.ask({
            agentId,
            threadId: thread(context),
            text: str(input.question).trim(),
            options: Array.isArray(input.options) ? (input.options as string[]) : [],
            allowText: input.allow_text === true,
            waitMs: context.options.waitMs,
            signal: context.signal,
          });
          if (result.state === 'answered') return `The person answered: ${result.answer}`;
          if (result.state === 'cancelled')
            return 'The person dismissed the question. Go on without it.';
          return 'The person has not answered yet. The question stays open in the conversation. End your turn now; their answer will arrive as your next message.';
        },
      ),
      tool(
        'notify',
        'Tell the person something important while they may be away. Use sparingly.',
        {
          type: 'object',
          properties: { text: { type: 'string', maxLength: 500 } },
          required: ['text'],
          additionalProperties: false,
        },
        async (input, context) => {
          const { agentId, threadId } = caller(context);
          const sent = await host.notify(agentId, threadId, str(input.text));
          if (sent === 'sent') return 'Notified.';
          if (sent === 'off') return 'The person turned notifications off; it was not shown.';
          return 'Notifications are not available in this app yet; nothing was shown.';
        },
      ),
    ],
  };
}

export function routinesToolset(host: AgentToolHost): ToolsetDefinition<WaitOptions> {
  const fields = {
    name: { type: 'string', maxLength: 80 },
    instruction: {
      type: 'string',
      description: 'What you will be told each time.',
      maxLength: 4000,
    },
    schedule: scheduleSchema,
    time_zone: { type: 'string', description: 'IANA zone; default the computer’s.', maxLength: 64 },
    own_conversation: {
      type: 'boolean',
      description: 'Run in a conversation of its own instead of your main one.',
    },
  } as const;
  const inputOf = (input: Input): Partial<RoutineInput> => ({
    ...(input.name === undefined ? {} : { name: str(input.name) }),
    ...(input.instruction === undefined ? {} : { instruction: str(input.instruction) }),
    ...(input.schedule === undefined ? {} : { schedule: scheduleOf(input.schedule) }),
    ...(input.time_zone === undefined ? {} : { timeZone: opt(input.time_zone) }),
    ...(input.own_conversation === undefined
      ? {}
      : { ownConversation: input.own_conversation === true }),
  });
  return {
    id: 'routines',
    instructions: 'Your scheduled work. Runs only while the app runs.',
    parseOptions: parseWaitOptions,
    tools: [
      tool(
        'list_routines',
        'Your routines, with their schedule and next run.',
        noInput,
        (_input, context) => {
          const { agentId } = caller(context);
          const routines = host.routines(agentId);
          return routines.length === 0
            ? 'You have no routines.'
            : routines.map((r) => routineLine(host, r)).join('\n');
        },
        { readOnlyHint: true },
      ),
      tool(
        'create_routine',
        'Schedule recurring work for yourself. The person may be asked to approve it.',
        {
          type: 'object',
          properties: fields,
          required: ['name', 'instruction', 'schedule'],
          additionalProperties: false,
        },
        async (input, context) => {
          const { agentId, threadId } = caller(context);
          const routine = await host.createRoutine(
            agentId,
            threadId,
            {
              name: str(input.name),
              instruction: str(input.instruction),
              schedule: scheduleOf(input.schedule),
              timeZone: opt(input.time_zone),
              ownConversation: input.own_conversation === true,
            },
            context.signal,
          );
          return `Created: ${routineLine(host, routine).slice(2)}`;
        },
      ),
      tool(
        'update_routine',
        'Change one of your routines. The person may be asked to approve it.',
        {
          type: 'object',
          properties: { id: { type: 'string', maxLength: 64 }, ...fields },
          required: ['id'],
          additionalProperties: false,
        },
        async (input, context) => {
          const { agentId, threadId } = caller(context);
          const routine = await host.updateRoutine(
            agentId,
            threadId,
            str(input.id),
            inputOf(input),
            context.signal,
          );
          return `Updated: ${routineLine(host, routine).slice(2)}`;
        },
      ),
      tool(
        'pause_routine',
        'Pause or resume one of your routines.',
        {
          type: 'object',
          properties: { id: { type: 'string', maxLength: 64 }, paused: { type: 'boolean' } },
          required: ['id', 'paused'],
          additionalProperties: false,
        },
        (input, context) => {
          const { agentId } = caller(context);
          const routine = host.pauseRoutine(agentId, str(input.id), input.paused === true);
          return routine.active ? 'Resumed.' : 'Paused.';
        },
      ),
      tool(
        'delete_routine',
        'Delete one of your routines.',
        {
          type: 'object',
          properties: { id: { type: 'string', maxLength: 64 } },
          required: ['id'],
          additionalProperties: false,
        },
        (input, context) => {
          const { agentId } = caller(context);
          host.deleteRoutine(agentId, str(input.id));
          return 'Deleted.';
        },
        { destructiveHint: true },
      ),
    ],
  };
}

export function agentsToolset(host: AgentToolHost): ToolsetDefinition<WaitOptions> {
  return {
    id: 'agents',
    instructions: 'The other agents in this app: list them and message them.',
    parseOptions: parseWaitOptions,
    tools: [
      tool(
        'list_agents',
        'The other agents: name, role, and whether they are busy or paused.',
        noInput,
        (_input, context) => {
          const { agentId } = caller(context);
          const others = host.agents(agentId);
          if (others.length === 0) return 'There are no other agents.';
          return others
            .map((a) => {
              const state = a.paused ? 'paused' : a.busy ? 'busy' : 'free';
              return `- ${a.name}${a.role === '' ? '' : ` (${a.role})`}: ${state}`;
            })
            .join('\n');
        },
        { readOnlyHint: true },
      ),
      tool(
        'send_message',
        'Ask another agent for something and wait for its reply. If the reply is not ready when this returns, it arrives as your next message.',
        {
          type: 'object',
          properties: {
            to: { type: 'string', description: 'The agent’s name.', maxLength: 80 },
            text: { type: 'string', maxLength: 8000 },
          },
          required: ['to', 'text'],
          additionalProperties: false,
        },
        async (input, context) => {
          const { agentId, threadId } = caller(context);
          return host.sendMessage({
            agentId,
            threadId,
            to: str(input.to),
            text: str(input.text),
            waitMs: context.options.waitMs,
            signal: context.signal,
          });
        },
      ),
      tool(
        'create_agent',
        'Create a new agent to hand work to. The person is asked first; it never gets more access than you.',
        {
          type: 'object',
          properties: {
            name: { type: 'string', maxLength: 40 },
            role: { type: 'string', maxLength: 120 },
            instructions: { type: 'string', maxLength: 8000 },
          },
          required: ['name', 'role', 'instructions'],
          additionalProperties: false,
        },
        async (input, context) => {
          const { agentId, threadId } = caller(context);
          const created = await host.createAgent(
            agentId,
            threadId,
            { name: str(input.name), role: str(input.role), instructions: str(input.instructions) },
            context.signal,
          );
          return `Created ${created.name}.`;
        },
      ),
    ],
  };
}
