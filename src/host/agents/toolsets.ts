import type {
  Memory,
  MemoryKind,
  Routine,
  RoutineSchedule,
  RoutineTarget,
} from '../../shared/agents';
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
  lifeAgain,
  lifeBefore,
  lifeInput,
  lifeOfInput,
  lifeProperties,
  type RoutineLifeHost,
  SET_LIFE_DESCRIPTION,
  setLifeSchema,
} from './routine-tools';
import { SCHEDULE_FORMS, scheduleFrom } from './schedule-words';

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
  /** Where it runs; `null` when the agent did not say. */
  readonly conversation: RoutineTarget | null;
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
      readonly conversation: RoutineTarget | null;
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

/** What a schedule was before it became a line of words: conversations begun then still write it. */
const scheduleBefore: ObjectSchema = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: ['once', 'interval', 'daily', 'weekly', 'monthly', 'cron'] },
    at: { type: 'string', maxLength: 16 },
    every: { type: 'integer', minimum: 1, maximum: 10080 },
    unit: { type: 'string', enum: ['minutes', 'hours'] },
    from: { type: 'string', maxLength: 5 },
    to: { type: 'string', maxLength: 5 },
    days: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 }, maxItems: 7 },
    time: { type: 'string', maxLength: 5 },
    day: { type: 'integer', minimum: 1, maximum: 31 },
    expression: { type: 'string', maxLength: 120 },
  },
  required: ['kind'],
  additionalProperties: false,
};

/** The routine tools' arguments, bare; `create_routine` alone says what each is. */
const routineAgain = {
  name: { type: 'string', maxLength: 80 },
  instruction: { type: 'string', maxLength: 4000 },
  schedule: { type: 'string', maxLength: 200, also: scheduleBefore },
  time_zone: { type: 'string', maxLength: 64 },
  conversation: { type: 'string', enum: ['new', 'own', 'main'] },
  ...lifeAgain,
} as const;

const routineFields = {
  name: routineAgain.name,
  instruction: {
    ...routineAgain.instruction,
    description:
      'What you are told each time. The person reads it too: plain words, no tool names.',
  },
  schedule: { ...routineAgain.schedule, description: `Local time: ${SCHEDULE_FORMS}.` },
  time_zone: { ...routineAgain.time_zone, description: 'IANA zone; default the computer’s.' },
  conversation: {
    ...routineAgain.conversation,
    description:
      'new: a fresh one each time, by far the cheapest; use it whenever a run needs nothing said before (your notes are always there). own: one that goes on. main (default): your main one.',
  },
  ...lifeProperties,
} as const;

/** Arguments the routine tools took before, still read. */
const routineBefore = { own_conversation: { type: 'boolean' }, ...lifeBefore } as const;

function conversationOf(input: Input): RoutineTarget | null {
  if (input.conversation === 'new') return 'each';
  if (input.conversation === 'own' || input.own_conversation === true) return 'own';
  if (input.conversation === 'main' || input.own_conversation === false) return 'main';
  return null;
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
    parseOptions: parseWaitOptions,
    tools: [
      tool(
        'remember',
        'Keep one fact, preference of the person or lesson for later conversations, in one sentence. Never secrets.',
        {
          type: 'object',
          properties: {
            text: { type: 'string', maxLength: 1000 },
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
        'Search your notes: words match by prefix, best first.',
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
        'Remove a note that turned out wrong, by its id from recall.',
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
    parseOptions: parseWaitOptions,
    tools: [
      tool(
        'ask',
        'Ask the person and wait. If they have not answered when it returns, end your turn: the answer arrives as your next message.',
        {
          type: 'object',
          properties: {
            question: { type: 'string', maxLength: 2000 },
            options: {
              type: 'array',
              description: 'Choices to offer; leave out for a free answer.',
              items: { type: 'string', maxLength: 200 },
              maxItems: 8,
            },
            allow_text: {
              type: 'boolean',
              description: 'With options: they may also type their own.',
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
        'Tell the person something important while they may be away. Sparingly.',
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
  const inputOf = (input: Input): Partial<RoutineInput> => ({
    ...(input.name === undefined ? {} : { name: str(input.name) }),
    ...(input.instruction === undefined ? {} : { instruction: str(input.instruction) }),
    ...(input.schedule === undefined ? {} : { schedule: scheduleFrom(input.schedule) }),
    ...(input.time_zone === undefined ? {} : { timeZone: opt(input.time_zone) }),
    conversation: conversationOf(input),
    ...(input.reason === undefined ? {} : { reason: str(input.reason) }),
    ...(input.lasts === undefined ? {} : { life: lifeOfInput(input) }),
  });
  return {
    id: 'routines',
    parseOptions: parseWaitOptions,
    tools: [
      tool(
        'list_routines',
        'Your routines: id, schedule, next run.',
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
        'Do work at a time (“every day at 9”, “tomorrow at 8”): each run is one turn of yours, while the app runs. To be told when something changes (“tell me when…”), start a watch instead. The person may be asked to approve it. Then tell them in one plain sentence what you set up and when it runs next.',
        {
          type: 'object',
          properties: routineFields,
          unlisted: routineBefore,
          required: ['name', 'instruction', 'schedule', 'reason', 'lasts'],
          additionalProperties: false,
        },
        async (input, context) => {
          const { agentId, threadId } = caller(context);
          const schedule = scheduleFrom(input.schedule);
          const routine = await host.createRoutine(
            agentId,
            threadId,
            {
              name: str(input.name),
              instruction: str(input.instruction),
              schedule,
              timeZone: opt(input.time_zone),
              conversation: conversationOf(input),
              reason: str(input.reason),
              // One time lasts until its time, whatever `lasts` says.
              life: schedule?.kind === 'once' ? { kind: 'always' } : lifeOfInput(input),
            },
            context.signal,
          );
          return `Created: ${routineLine(host, routine).slice(2)}`;
        },
      ),
      tool(
        'update_routine',
        'Change one of your routines: its id and what changes, as in create_routine. The person may be asked to approve it.',
        {
          type: 'object',
          properties: { id: { type: 'string', maxLength: 64 }, ...routineAgain },
          unlisted: routineBefore,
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
        'Offer the person a routine for you, when recurring work would help them, as a card they accept or dismiss. prompt is its instruction; the rest as in create_routine.',
        {
          type: 'object',
          properties: {
            name: routineAgain.name,
            prompt: routineAgain.instruction,
            schedule: routineAgain.schedule,
            time_zone: routineAgain.time_zone,
            conversation: routineAgain.conversation,
          },
          required: ['name', 'prompt', 'schedule'],
          additionalProperties: false,
        },
        (input, context) => {
          const { agentId, threadId } = caller(context);
          return host.suggestRoutine(agentId, threadId, {
            name: str(input.name),
            prompt: str(input.prompt),
            schedule: scheduleFrom(input.schedule),
            timeZone: opt(input.time_zone),
            conversation: conversationOf(input),
          });
        },
      ),
    ],
  };
}

const memberFields = {
  name: { type: 'string', maxLength: 40 },
  role: {
    type: 'string',
    description: 'What it is for, four words at most (“Finds opening hours”).',
    maxLength: 120,
  },
  instructions: { type: 'string', maxLength: 8000 },
} as const;

const memberSchema: ObjectSchema = {
  type: 'object',
  properties: memberFields,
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

const MESSAGE_DESCRIPTION =
  'Ask another agent, by name, for something and wait for its reply; a late one arrives as your next message.';
const CREATE_DESCRIPTION =
  'Create a new agent to hand work to. The person is asked first; it never gets more access than you.';

export function agentsToolset(host: AgentToolHost): ToolsetDefinition<AgentsToolOptions> {
  const messageSchema: ObjectSchema = {
    type: 'object',
    properties: {
      to: { type: 'string', maxLength: 80 },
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
    parseOptions: parseAgentsOptions,
    tools: [
      tool(
        'list_agents',
        'The other agents: name, role, busy or paused.',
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
        ...tool<AgentsToolOptions>('send_message', MESSAGE_DESCRIPTION, messageSchema, sendMessage),
        describeFor: (options: AgentsToolOptions) =>
          options.chief
            ? 'Pass another agent news, or ask it a question it can answer from what it knows, and wait for its reply. A message hands over no work: anything you want an agent to do, however small, is a task for assign.'
            : MESSAGE_DESCRIPTION,
      },
      {
        ...tool<AgentsToolOptions>(
          'create_agent',
          CREATE_DESCRIPTION,
          {
            type: 'object',
            properties: {
              ...memberFields,
              tool: {
                type: 'string',
                description: 'Only for another coding tool than yours.',
                maxLength: 40,
              },
              model: {
                type: 'string',
                description: 'Only for another model than yours.',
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
            ? 'Create a new agent when the person asks for one or a kind of work has no owner. It exists at once, so you can assign it work in the same turn. It never gets more access than you. Never two for the same role: check list_agents first.'
            : CREATE_DESCRIPTION,
        available: (options: AgentsToolOptions) => !options.chief || options.creates === 'itself',
      },
      tool<AgentsToolOptions>(
        'mention',
        'Bring another member of this room in: it answers after your message, with the room so far. Only when its part is needed; each mention spends its plan.',
        {
          type: 'object',
          properties: { agent: { type: 'string', maxLength: 80 } },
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
        'Every agent you lead: its state now, what it does, when it was last active, open questions, last failure.',
        noInput,
        (_input, context) => host.teamStatus(caller(context).agentId),
        { readOnlyHint: true },
      ),
      teamTool(
        'assign',
        'Hand work to the agent that owns that kind of work: anything it is to do, however small (look something up, make something, remember something): this, not send_message. Returns at once with a delegation id; the answer arrives later as your next message naming it, so do not wait or poll. Never the same task to two agents.',
        {
          type: 'object',
          properties: {
            agent: { type: 'string', maxLength: 80 },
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
                'true to ask for more on the task you last gave it (one more detail, a correction): it goes on in the same conversation.',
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
        'Read what an agent you lead did: what it was asked, its steps, its answers, open questions, its last failure. Newest first, a few turns a page.',
        {
          type: 'object',
          properties: {
            agent: { type: 'string', maxLength: 80 },
            page: {
              type: 'integer',
              minimum: 1,
              maximum: 50,
              description: 'Default 1.',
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
        'Answer for the person a plain question an agent on your task waits on, when they already told you the answer. Never an approval (opening a site, sending, deleting, spending): those are theirs alone.',
        {
          type: 'object',
          properties: {
            agent: { type: 'string', maxLength: 80 },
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
        'Tidy the watches and routines that ended. With no ids it lists them, with how and why each ended; with ids it removes those. Remove only what clearly has no use any more; leave what you cannot judge.',
        {
          type: 'object',
          properties: {
            ids: {
              type: 'array',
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
        'The tasks you handed out, open ones first, with their state.',
        noInput,
        (_input, context) => host.delegationLines(caller(context).agentId),
        { readOnlyHint: true },
      ),
      teamTool(
        'team_digest',
        'The facts for a briefing, asking no one: what each agent did since a time and everything that waits for the person.',
        {
          type: 'object',
          properties: {
            since: {
              type: 'string',
              description: 'ISO time. Default: the last briefing, or a day ago.',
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
        'Propose one new specialist when a kind of work keeps coming with no owner: a card the person accepts or dismisses.',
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
        'Propose a team of two to five agents when the person asks for one: a card where they pick who to create.',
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
