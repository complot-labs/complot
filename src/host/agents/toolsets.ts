import type { Memory, MemoryKind, Routine, RoutineSchedule } from '../../shared/agents';
import { MEMORY_KINDS } from '../../shared/agents';
import type { Life } from '../../shared/routine-life';
import type {
  ObjectSchema,
  ToolCallContext,
  ToolDefinition,
  ToolResult,
  ToolsetDefinition,
} from '../tools/types';
import { ToolError } from '../tools/types';
import { shortRole } from './chief';
import { chiefAnsweredInCall } from './framing';
import type { AskResult } from './questions';
import {
  END_ROUTINE_DESCRIPTION,
  endInput,
  endRoutineSchema,
  lifeInput,
  lifeOfInput,
  lifeProperties,
  type RoutineLifeHost,
  SET_LIFE_DESCRIPTION,
  setLifeSchema,
} from './routine-tools';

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

/** The `agents` toolset's options: the waits, and what this session may do as a member of the team. */
export interface AgentsToolOptions extends WaitOptions {
  /** The session is the chief of staff's: the team tools are offered. */
  readonly chief: boolean;
  /** The session is a member's conversation for this room: `mention` is offered. */
  readonly room: string | null;
  /** How the chief gets a new agent: it creates it itself, or the person is asked first. */
  readonly creates: 'itself' | 'ask';
}

export function parseAgentsOptions(raw: unknown): AgentsToolOptions {
  const wait = parseWaitOptions(raw);
  const chief = raw === null || raw === undefined ? false : (raw as { chief?: unknown }).chief;
  if (chief !== undefined && typeof chief !== 'boolean') throw new Error('chief must be a boolean');
  const room = raw === null || raw === undefined ? null : (raw as { room?: unknown }).room;
  if (room !== undefined && room !== null && typeof room !== 'string') {
    throw new Error('room must be a room id');
  }
  const creates =
    raw === null || raw === undefined ? 'ask' : (raw as { creates?: unknown }).creates;
  if (creates !== undefined && creates !== 'itself' && creates !== 'ask') {
    throw new Error('creates must be itself or ask');
  }
  return {
    ...wait,
    chief: chief === true,
    room: typeof room === 'string' ? room : null,
    creates: creates === 'itself' ? 'itself' : 'ask',
  };
}

/** A new agent as an agent proposes it. */
export interface AgentProposalInput {
  readonly name: string;
  readonly role: string;
  readonly instructions: string;
}

export interface RoutineInput {
  readonly name: string;
  readonly instruction: string;
  readonly schedule: RoutineSchedule | null;
  readonly timeZone: string | null;
  readonly ownConversation: boolean | null;
  /** Why it exists and how long it runs (`create_routine` requires both). */
  readonly reason?: string | null;
  readonly life?: Life | null;
}

/** What the agent toolsets ask of the agents domain. Every call names the calling agent. */
export interface AgentToolHost extends RoutineLifeHost {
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
  /** Turning on again what the person (or the app) stopped asks the person first. */
  pauseRoutine(
    agentId: string,
    threadId: string | null,
    id: string,
    paused: boolean,
    signal: AbortSignal,
  ): Promise<Routine>;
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

  // The chief of staff's team tools; each refuses a caller that does not lead.
  /** The chief's new agent: made at once, or a card when it asks first. */
  makeAgent(
    agentId: string,
    threadId: string | null,
    input: {
      readonly name: string;
      readonly role: string;
      readonly instructions: string;
      readonly tool: string | null;
      readonly model: string | null;
    },
  ): Promise<string>;
  /** An agent's conversation read back, newest first, a page at a time. */
  readAgent(agentId: string, agent: string, page: number): string;
  /** A plain question of an agent on the chief's task, answered for the person. */
  answerQuestion(agentId: string, agent: string, answer: string): string;
  teamStatus(agentId: string): string;
  /** The chief of staff: lists what has ended in the team (no ids) or removes those named. */
  removeEnded(agentId: string, ids: readonly string[]): string;
  assign(input: {
    readonly agentId: string;
    readonly threadId: string | null;
    readonly agent: string;
    readonly task: string;
    readonly followUp?: boolean;
  }): Promise<string>;
  delegationLines(agentId: string): string;
  teamDigest(agentId: string, since: string | null): string;
  propose(
    agentId: string,
    threadId: string | null,
    kind: 'agent' | 'team',
    members: readonly AgentProposalInput[],
  ): string;
  /** Inside a room turn: brings another member in after this answer. */
  mention(agentId: string, threadId: string | null, agent: string): string;
  /** Any agent: a routine for itself, offered to the person as a card. */
  suggestRoutine(
    agentId: string,
    threadId: string | null,
    input: {
      readonly name: string;
      readonly prompt: string;
      readonly schedule: RoutineSchedule | null;
      readonly timeZone: string | null;
    },
  ): string;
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

function tool<O extends WaitOptions = WaitOptions>(
  name: string,
  description: string,
  inputSchema: ObjectSchema,
  run: (
    input: Input,
    context: ToolCallContext<O>,
  ) => Promise<ToolResult | string> | ToolResult | string,
  annotations?: ToolDefinition<O>['annotations'],
  available?: (options: O) => boolean,
): ToolDefinition<O> {
  return {
    name,
    description,
    inputSchema,
    ...(annotations === undefined ? {} : { annotations }),
    ...(available === undefined ? {} : { available }),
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
    kind: {
      type: 'string',
      enum: ['once', 'interval', 'daily', 'weekly', 'monthly', 'cron'],
      description:
        'once: one time, give at. interval: every N minutes or hours, give every and unit. daily: every day, give time. weekly: give days and time. monthly: give day and time. cron: only if nothing else fits.',
    },
    at: {
      type: 'string',
      description: 'once: local date and time, YYYY-MM-DDTHH:mm',
      maxLength: 16,
    },
    every: {
      type: 'integer',
      description:
        'interval: how many units, with unit: 1 or more (every 15 minutes: every 15, unit minutes)',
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
  const state =
    routine.ended != null
      ? `ended (${routine.ended.reason || routine.ended.by})`
      : routine.active
        ? 'active'
        : `paused (${routine.pausedReason ?? 'person'})`;
  const next =
    routine.nextRunAt === null ? '' : `, next ${new Date(routine.nextRunAt).toISOString()}`;
  const life =
    routine.life == null
      ? ', no reason or end recorded yet'
      : routine.life.kind === 'always'
        ? ', no end'
        : routine.life.kind === 'until'
          ? `, until ${routine.life.at.replace('T', ' ')}`
          : `, until ${routine.life.condition}`;
  return `- [${routine.id}] ${routine.name}: ${host.describe(routine)}; ${state}${next}${life}`;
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
                // No id: recall gives ids to forget by. Recorded with a real model: told
                // the id here, it quoted it in its answer, and the person read it.
                text: result.already ? 'Already remembered.' : 'Remembered.',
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
          if (result.state === 'answered') {
            return result.by === null
              ? `The person answered: ${result.answer}`
              : chiefAnsweredInCall(result.by.name, result.answer);
          }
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
      description:
        'What you will be told each time. The person reads it too: plain words, no tool names.',
      maxLength: 4000,
    },
    schedule: scheduleSchema,
    time_zone: { type: 'string', description: 'IANA zone; default the computer’s.', maxLength: 64 },
    own_conversation: {
      type: 'boolean',
      description: 'Run in a conversation of its own instead of your main one.',
    },
    ...lifeProperties,
  } as const;
  const inputOf = (input: Input): Partial<RoutineInput> => ({
    ...(input.name === undefined ? {} : { name: str(input.name) }),
    ...(input.instruction === undefined ? {} : { instruction: str(input.instruction) }),
    ...(input.schedule === undefined ? {} : { schedule: scheduleOf(input.schedule) }),
    ...(input.time_zone === undefined ? {} : { timeZone: opt(input.time_zone) }),
    ...(input.own_conversation === undefined
      ? {}
      : { ownConversation: input.own_conversation === true }),
    ...(input.reason === undefined ? {} : { reason: str(input.reason) }),
    ...(input.lasts === undefined ? {} : { life: lifeOfInput(input) }),
  });
  return {
    id: 'routines',
    instructions:
      'Routines are work you do at a time ("every day at 9", "every 15 minutes", "tomorrow at 8"). Each run is one turn of yours. They run while the app runs. To be told when something happens instead ("tell me when"), use a watch: it costs no turn until something changes. Every routine has a reason and a life: temporary (it ends on a date, or when something is true) or permanent; end one with end_routine when its need is gone. After you create one, tell the person in one plain sentence what you set up and when it runs next.',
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
        'Schedule work for yourself. Decide whether it is temporary (about something that ends) or permanent (no end in sight) and give its reason. The person may be asked to approve it. To be told when something changes ("tell me when…"), start a watch instead: it costs no turn until it changes.',
        {
          type: 'object',
          properties: fields,
          required: ['name', 'instruction', 'schedule', 'reason', 'lasts'],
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
              reason: str(input.reason),
              life: lifeOfInput(input),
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
        async (input, context) => {
          const { agentId, threadId } = caller(context);
          const routine = await host.pauseRoutine(
            agentId,
            threadId,
            str(input.id),
            input.paused === true,
            context.signal,
          );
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
      tool('end_routine', END_ROUTINE_DESCRIPTION, endRoutineSchema, (input, context) => {
        const { agentId, threadId } = caller(context);
        const { id, reason } = endInput(input);
        const routine = host.endRoutine(agentId, threadId, id, reason);
        return `Ended: ${routine.name}.`;
      }),
      tool('set_routine_life', SET_LIFE_DESCRIPTION, setLifeSchema, (input, context) => {
        const { agentId, threadId } = caller(context);
        const { id, reason, life } = lifeInput(input);
        const routine = host.setRoutineLife(agentId, threadId, id, reason, life);
        return `Recorded for ${routine.name}.`;
      }),
      tool(
        'suggest_routine',
        'Offer the person a routine for yourself when recurring work would help them. It shows as a card they accept or dismiss; nothing is created until they accept.',
        {
          type: 'object',
          properties: {
            name: { type: 'string', maxLength: 80 },
            prompt: {
              type: 'string',
              description:
                'What you will be told each time. The person reads it too: plain words, no tool names.',
              maxLength: 4000,
            },
            schedule: scheduleSchema,
            time_zone: fields.time_zone,
          },
          required: ['name', 'prompt', 'schedule'],
          additionalProperties: false,
        },
        (input, context) => {
          const { agentId, threadId } = caller(context);
          return host.suggestRoutine(agentId, threadId, {
            name: str(input.name),
            prompt: str(input.prompt),
            schedule: scheduleOf(input.schedule),
            timeZone: opt(input.time_zone),
          });
        },
      ),
    ],
  };
}

const memberSchema: ObjectSchema = {
  type: 'object',
  properties: {
    name: { type: 'string', maxLength: 40 },
    role: {
      type: 'string',
      description: 'What it is for, in four words at most ("Finds opening hours").',
      maxLength: 120,
    },
    instructions: { type: 'string', maxLength: 8000 },
  },
  required: ['name', 'role', 'instructions'],
  additionalProperties: false,
};

function memberOf(raw: unknown): AgentProposalInput {
  const value = (typeof raw === 'object' && raw !== null ? raw : {}) as Input;
  return {
    name: str(value.name),
    // What it is for, as a name: four words at most, cut between words.
    role: shortRole(str(value.role)),
    instructions: str(value.instructions),
  };
}

const leads = (options: AgentsToolOptions) => options.chief;

export function agentsToolset(host: AgentToolHost): ToolsetDefinition<AgentsToolOptions> {
  const messageSchema: ObjectSchema = {
    type: 'object',
    properties: {
      to: { type: 'string', description: 'The agent’s name.', maxLength: 80 },
      text: { type: 'string', maxLength: 8000 },
    },
    required: ['to', 'text'],
    additionalProperties: false,
  };
  const sendMessage = async (
    input: Input,
    context: ToolCallContext<AgentsToolOptions>,
  ): Promise<string> => {
    const { agentId, threadId } = caller(context);
    return host.sendMessage({
      agentId,
      threadId,
      to: str(input.to),
      text: str(input.text),
      waitMs: context.options.waitMs,
      signal: context.signal,
    });
  };
  const teamTool = (
    name: string,
    description: string,
    inputSchema: ObjectSchema,
    run: (
      input: Input,
      context: ToolCallContext<AgentsToolOptions>,
    ) => Promise<ToolResult | string> | ToolResult | string,
    annotations?: ToolDefinition<AgentsToolOptions>['annotations'],
  ) => tool<AgentsToolOptions>(name, description, inputSchema, run, annotations, leads);
  return {
    id: 'agents',
    instructions: 'The other agents in this app: list them and message them.',
    parseOptions: parseAgentsOptions,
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
      // One tool, said two ways: an agent that leads others gives work with assign, so its
      // message only talks (recorded with a real model: told "ask another agent for
      // something", a chief handed a task with send_message and no delegation existed).
      {
        ...tool<AgentsToolOptions>(
          'send_message',
          'Ask another agent for something and wait for its reply. If the reply is not ready when this returns, it arrives as your next message.',
          messageSchema,
          sendMessage,
        ),
        describeFor: (options: AgentsToolOptions) =>
          options.chief
            ? 'Pass another agent news, or ask it a question it can answer from what it knows, and wait for its reply. A message hands over no work: anything you want an agent to do, however small (look something up, make something, remember something), is a task for assign.'
            : 'Ask another agent for something and wait for its reply. If the reply is not ready when this returns, it arrives as your next message.',
      },
      {
        ...tool<AgentsToolOptions>(
          'create_agent',
          'Create a new agent to hand work to. The person is asked first; it never gets more access than you.',
          {
            type: 'object',
            properties: {
              name: { type: 'string', maxLength: 40 },
              role: {
                type: 'string',
                description: 'What it is for, in four words at most ("Finds opening hours").',
                maxLength: 120,
              },
              instructions: { type: 'string', maxLength: 8000 },
              tool: {
                type: 'string',
                description: 'Only to run it on another coding tool than yours. Default: yours.',
                maxLength: 40,
              },
              model: {
                type: 'string',
                description: 'Only to give it another model than yours. Default: yours.',
                maxLength: 80,
              },
            },
            required: ['name', 'role', 'instructions'],
            additionalProperties: false,
          },
          async (input, context) => {
            const { agentId, threadId } = caller(context);
            const ask = {
              name: str(input.name),
              role: str(input.role),
              instructions: str(input.instructions),
            };
            if (context.options.chief) {
              return host.makeAgent(agentId, threadId, {
                ...ask,
                tool: opt(input.tool),
                model: opt(input.model),
              });
            }
            const created = await host.createAgent(agentId, threadId, ask, context.signal);
            return `Created ${created.name}.`;
          },
        ),
        // The chief's agent exists at once; when it asks first, it proposes instead (below).
        describeFor: (options: AgentsToolOptions) =>
          options.chief
            ? 'Create a new agent when the person asks for one or a kind of work has no owner: you give its name, role and instructions, and it exists at once, so you can assign it work in the same turn. It never gets more access than you and runs on your tool and model unless you name others. Never two agents for the same role: check list_agents first.'
            : 'Create a new agent to hand work to. The person is asked first; it never gets more access than you.',
        available: (options: AgentsToolOptions) => !options.chief || options.creates === 'itself',
      },
      tool<AgentsToolOptions>(
        'mention',
        'Bring another member of this room in: it answers in the room after your message, with the room so far. Only when its part is needed; each mention spends that agent’s plan.',
        {
          type: 'object',
          properties: {
            agent: { type: 'string', description: 'The member’s name.', maxLength: 80 },
          },
          required: ['agent'],
          additionalProperties: false,
        },
        (input, context) => {
          const { agentId, threadId } = caller(context);
          return host.mention(agentId, threadId, str(input.agent));
        },
        undefined,
        (options) => options.room !== null,
      ),
      teamTool(
        'team_status',
        'Every agent you lead: its state now, what it is doing, when it was last active, open questions, its last failure.',
        noInput,
        (_input, context) => host.teamStatus(caller(context).agentId),
        { readOnlyHint: true },
      ),
      teamTool(
        'assign',
        'Hand work to the agent that owns that kind of work: anything you want it to do, however small (look something up, make something, remember something). Use this, not send_message, whenever an agent is to do something. Returns at once with a delegation id; the answer arrives later as your next message naming that delegation, so do not wait or poll. One owner per stage: never give the same task to two agents.',
        {
          type: 'object',
          properties: {
            agent: { type: 'string', description: 'The agent’s name.', maxLength: 80 },
            task: {
              type: 'string',
              description: 'Everything the agent needs to do it, in one message.',
              maxLength: 8000,
            },
            // Live, 2026-12-14, a free model through one coding tool: asked to "ask it for one
            // more detail", it set follow_up on its first try. The person's words met these.
            follow_up: {
              type: 'boolean',
              description:
                'true to ask for more on the task you last gave this agent (one more detail, a correction): it continues in the same conversation, with what it already found.',
            },
          },
          required: ['agent', 'task'],
          additionalProperties: false,
        },
        (input, context) => {
          const { agentId, threadId } = caller(context);
          return host.assign({
            agentId,
            threadId,
            agent: str(input.agent),
            task: str(input.task),
            followUp: input.follow_up === true,
          });
        },
      ),
      teamTool(
        'read_agent',
        'Read what an agent you lead did: what it was asked, its steps one line each, what it answered, open questions and its last failure. Newest first, a few turns a page.',
        {
          type: 'object',
          properties: {
            agent: { type: 'string', description: 'The agent’s name.', maxLength: 80 },
            page: {
              type: 'integer',
              minimum: 1,
              maximum: 50,
              description: 'Default 1, the newest.',
            },
          },
          required: ['agent'],
          additionalProperties: false,
        },
        (input, context) =>
          host.readAgent(
            caller(context).agentId,
            str(input.agent),
            typeof input.page === 'number' ? input.page : 1,
          ),
        { readOnlyHint: true },
      ),
      teamTool(
        'answer_question',
        'Answer for the person a plain question an agent on your task is waiting on, when the person already told you the answer. Never for an approval (opening a site, sending, deleting, spending): those are the person’s alone.',
        {
          type: 'object',
          properties: {
            agent: { type: 'string', description: 'The agent’s name.', maxLength: 80 },
            answer: { type: 'string', maxLength: 2000 },
          },
          required: ['agent', 'answer'],
          additionalProperties: false,
        },
        (input, context) =>
          host.answerQuestion(caller(context).agentId, str(input.agent), str(input.answer)),
      ),
      teamTool(
        'remove_ended',
        'Tidy the watches and routines that have ended. Call it with no ids to list them, with how and why each ended. Then call it with the ids of the ones that clearly have no use any more (the person said stop, the event is over, a one-time thing is done). Leave any you cannot judge. Only ended ones can be removed.',
        {
          type: 'object',
          properties: {
            ids: {
              type: 'array',
              description:
                'The ids from the list (or names) to remove. Leave out to list what has ended.',
              items: { type: 'string', maxLength: 80 },
              maxItems: 50,
            },
          },
          additionalProperties: false,
        },
        (input, context) =>
          host.removeEnded(
            caller(context).agentId,
            Array.isArray(input.ids)
              ? input.ids.filter((id): id is string => typeof id === 'string')
              : [],
          ),
      ),
      teamTool(
        'delegations',
        'The tasks you handed out: open ones first, then the latest, with their state.',
        noInput,
        (_input, context) => host.delegationLines(caller(context).agentId),
        { readOnlyHint: true },
      ),
      teamTool(
        'team_digest',
        'The facts for a briefing, without asking anyone: what each agent did since a time (conversations, routine runs, delegations, files, failures) and everything that waits for the person.',
        {
          type: 'object',
          properties: {
            since: {
              type: 'string',
              description: 'ISO date and time. Default: the last briefing, or one day ago.',
              maxLength: 40,
            },
          },
          additionalProperties: false,
        },
        (input, context) => host.teamDigest(caller(context).agentId, opt(input.since)),
        { readOnlyHint: true },
      ),
      // When the chief asks first, it offers and the person decides; otherwise it creates each.
      tool<AgentsToolOptions>(
        'propose_agent',
        'Propose one new specialist when a kind of work keeps coming with no owner. It shows as a card; the person decides, and nothing is created until they accept.',
        memberSchema,
        (input, context) => {
          const { agentId, threadId } = caller(context);
          return host.propose(agentId, threadId, 'agent', [memberOf(input)]);
        },
        undefined,
        (options) => options.chief && options.creates === 'ask',
      ),
      tool<AgentsToolOptions>(
        'propose_team',
        'Propose a small team (two to five agents) when the person asks for one. It shows as a card; the person picks who to create.',
        {
          type: 'object',
          properties: {
            members: { type: 'array', items: memberSchema, maxItems: 5 },
          },
          required: ['members'],
          additionalProperties: false,
        },
        (input, context) => {
          const { agentId, threadId } = caller(context);
          const members = Array.isArray(input.members) ? input.members.map(memberOf) : [];
          return host.propose(agentId, threadId, 'team', members);
        },
        undefined,
        (options) => options.chief && options.creates === 'ask',
      ),
    ],
  };
}
