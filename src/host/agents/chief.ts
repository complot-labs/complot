import type { Agent, AgentQuestion, AgentStatus, Delegation } from '../../shared/agents';
import type { Ending } from '../../shared/routine-life';
import type { Item, MessageOrigin, ProviderStatus, SessionControl } from '../../shared/sessions';

/**
 * An agent's state in a few words, for the chief of staff (written for the
 * model, in English, like the rest of its instructions and tool results).
 */
export function stateWords(status: AgentStatus | null): string {
  if (status === null) return 'unknown';
  switch (status.state) {
    case 'paused':
      return status.failed ? 'paused; its last turn failed' : 'paused';
    case 'waiting':
      return status.waitingFor === 'takeOver'
        ? 'waiting for the person to take over a page'
        : status.waitingFor === 'answer'
          ? 'waiting for the person to answer a question'
          : 'waiting for the person to approve something';
    case 'working':
      return status.activity === null ? 'working' : `working (${status.activity})`;
    case 'limited': {
      const limit =
        status.resetsAt === null
          ? 'at its plan limit'
          : `at its plan limit until ${new Date(status.resetsAt).toISOString()}`;
      return status.failed ? `${limit}; its last turn failed` : limit;
    }
    case 'failed':
      return status.error === null
        ? 'its last turn failed'
        : `its last turn failed: ${status.error}`;
    case 'doneUnread':
    case 'idle':
      return 'free';
  }
}

// ------------------------------------------------------------- new agents

/**
 * How the chief of staff gets a new agent. `itself`: it exists at once;
 * `ask`: a card the person accepts. Where the chief's permission asks nothing
 * it creates without asking, whatever the setting says: one rule, never two
 * controls that contradict.
 */
export type ChiefCreates = 'itself' | 'ask';

export function chiefCreates(setting: ChiefCreates, asksNothing: boolean): ChiefCreates {
  return asksNothing ? 'itself' : setting;
}

/** Why a new agent of the chief's is refused: the code, and the sentence for the model. */
export interface MakingRefusal {
  readonly code: 'name' | 'role' | 'teamSize' | 'perDay';
  readonly message: string;
}

/** A role as two roles are compared: case, spacing, articles and end punctuation do not count. */
export function roleKey(role: string): string {
  return role
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\b(a|an|the|el|la|los|las|un|una)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A role is a name of what an agent is for: at most this many words. */
export const ROLE_WORDS = 4;

/** Words that lead on to the next one: a role cut there would hang. */
const LEADS_ON = new Set(
  'and or of the a an to for with in on at by from y o u e de del el la los las un una para con en por a al'.split(
    ' ',
  ),
);

/**
 * The role the chief wrote, as the app keeps it: four words at most, cut between words, never
 * on a word that leads on to the next or on a comma ("Researches questions and reports").
 */
export function shortRole(role: string): string {
  const words = role
    .trim()
    .split(/\s+/u)
    .filter((word) => word !== '');
  const kept = words.slice(0, ROLE_WORDS);
  if (kept.length === words.length) return kept.join(' ');
  while (kept.length > 1) {
    const last = (kept.at(-1) ?? '').replace(/[,;:·–—-]+$/u, '');
    if (last !== '' && !LEADS_ON.has(last.toLowerCase())) {
      kept[kept.length - 1] = last;
      break;
    }
    kept.pop();
  }
  return kept.join(' ').replace(/[,;:·–—-]+$/u, '');
}

const DAY_MS = 24 * 3_600_000;

/**
 * The guard rails of an agent the chief creates itself, before anything is
 * made: no second agent with the same name or the same role, a ceiling on the
 * team's size, and one on how many it creates in a day (the last 24 hours).
 */
export function makingRefusal(input: {
  readonly name: string;
  readonly role: string;
  readonly chiefId: string;
  readonly agents: readonly Pick<Agent, 'id' | 'name' | 'role' | 'createdBy' | 'createdAt'>[];
  readonly now: number;
  readonly perDay: number;
  readonly teamSize: number;
}): MakingRefusal | null {
  const others = input.agents.filter((agent) => agent.id !== input.chiefId);
  const name = input.name.trim().toLowerCase();
  const sameName = others.find((agent) => agent.name.trim().toLowerCase() === name);
  if (sameName !== undefined) {
    return {
      code: 'name',
      message: `There is already an agent called ${sameName.name}. Hand it the work with assign, or choose another name.`,
    };
  }
  const role = roleKey(input.role);
  const sameRole = role === '' ? undefined : others.find((agent) => roleKey(agent.role) === role);
  if (sameRole !== undefined) {
    return {
      code: 'role',
      message: `${sameRole.name} already does that (${sameRole.role.trim()}). Hand it the work with assign instead of making a second one.`,
    };
  }
  if (others.length >= input.teamSize) {
    return {
      code: 'teamSize',
      message: `Your team already has ${others.length} agents, the most the person allows. Give the work to one of them, or tell the person they can raise the limit in Settings.`,
    };
  }
  const today = others.filter(
    (agent) => agent.createdBy === input.chiefId && agent.createdAt > input.now - DAY_MS,
  ).length;
  if (today >= input.perDay) {
    return {
      code: 'perDay',
      message: `You created ${today} agents in the last day, the most the person allows. Give the work to one of them, or tell the person they can raise the limit in Settings.`,
    };
  }
  return null;
}

/** A tool the chief named, found by its id or its product name; the reason when it cannot be used. */
export function pickTool(
  named: string | null,
  chiefProvider: string,
  providers: readonly ProviderStatus[],
): { readonly providerId: string } | { readonly refusal: string } {
  const wanted = named?.trim().toLowerCase() ?? '';
  if (wanted === '') return { providerId: chiefProvider };
  const usable = providers.filter(
    (provider) => provider.state === 'ready' && provider.capabilities.includes('tools'),
  );
  const found = providers.find(
    (provider) => provider.id === wanted || provider.name.toLowerCase() === wanted,
  );
  if (found === undefined || !usable.includes(found)) {
    const names = usable.map((provider) => provider.name).join(', ');
    return {
      refusal: `${named} is not a coding tool an agent can run on here. Ready: ${names === '' ? 'none' : names}.`,
    };
  }
  return { providerId: found.id };
}

/** A model the chief named, by the tool's own id or label; the reason, with the choices, when it is not one. */
export function pickModel(
  named: string | null,
  controls: readonly SessionControl[],
): { readonly control: string; readonly value: string } | { readonly refusal: string } | null {
  const wanted = named?.trim().toLowerCase() ?? '';
  if (wanted === '') return null;
  const control = controls.find((entry) => entry.role === 'model');
  if (control === undefined) return { refusal: 'This tool has no choice of model.' };
  const option = control.options.find(
    (entry) =>
      entry.unavailable === null &&
      (entry.id.toLowerCase() === wanted || entry.label.toLowerCase() === wanted),
  );
  if (option === undefined) {
    const names = control.options
      .filter((entry) => entry.unavailable === null)
      .map((entry) => entry.label)
      .slice(0, 20)
      .join(', ');
    return { refusal: `${named} is not one of this tool's models. Its models: ${names}.` };
  }
  return { control: control.id, value: option.id };
}

// ------------------------------------------------------------- read-back

/** Text that looks like a credential: never repeated to another model. */
export type SecretTest = (text: string) => boolean;

/** Turns of a conversation on one page of `read_agent`. */
export const TURNS_PER_PAGE = 4;
const STEPS_PER_TURN = 12;
const HIDDEN = '(hidden: it looks like a secret)';

function clip(text: string, limit: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= limit ? flat : `${flat.slice(0, limit - 1)}…`;
}

/** Who started a turn, in a few words for the chief. */
function askedBy(
  origin: MessageOrigin | null | undefined,
  chiefId: string,
  name: (agentId: string) => string,
): string {
  if (origin === null || origin === undefined) return 'the person';
  switch (origin.kind) {
    case 'agent': {
      const who = origin.agentId === chiefId ? 'you' : name(origin.agentId);
      const about = origin.about ?? null;
      if (about?.kind === 'delegation') {
        return about.direction === 'task' ? `task from ${who}` : `news for ${who}`;
      }
      return `message from ${who}`;
    }
    case 'routine':
      return `its routine "${origin.name}"`;
    case 'answer':
      return 'an answer it was waiting for';
    case 'room':
      return `the room "${origin.room}"`;
    case 'briefing':
      return 'a briefing';
    case 'greeting':
      return 'the app, greeting it';
    case 'watch':
      return `its watch on ${origin.app}`;
    case 'presence':
      return 'the app, asking it to greet the person';
    case 'goal':
      return 'its plan';
    case 'code':
      return 'its work in Code';
  }
}

const VERBS: Readonly<Record<string, string>> = {
  command: 'ran',
  edit: 'edited',
  read: 'read',
  search: 'searched',
  fetch: 'fetched',
  agent: 'asked a helper',
  todo: 'updated its plan',
};

/** One step of a turn in one line: what it did, on what, and how it went when not done. */
function stepLine(item: Extract<Item, { kind: 'tool' }>, secret: SecretTest): string {
  const tool = item.tool;
  const title = secret(tool.title) ? HIDDEN : clip(tool.title, 100);
  const verb = VERBS[tool.category] ?? tool.name.replace(/^mcp__[^_]+__/, '').replace(/_/g, ' ');
  const how =
    tool.status === 'failed'
      ? ' (failed)'
      : tool.status === 'denied'
        ? ' (refused)'
        : tool.status === 'running'
          ? ' (running)'
          : '';
  return title === '' || title === tool.name ? `${verb}${how}` : `${verb} ${title}${how}`;
}

/** The words a person reads for what started a turn: the origin's own, else the text the tool got. */
function saidOf(item: Extract<Item, { kind: 'user' }>): string {
  const origin = item.origin ?? null;
  if (origin !== null && 'said' in origin && typeof origin.said === 'string') return origin.said;
  return item.text;
}

/**
 * An agent's conversation read back for the chief: what it was asked, its
 * work one line per step, what it answered, newest first, a few turns a page.
 * Bounded, so a small model is not flooded; what looks like a secret is left
 * out, and the engine never kept the answer to a secret question anyway.
 */
export function readBack(input: {
  readonly agent: Pick<Agent, 'name' | 'role'>;
  readonly state: string;
  readonly items: readonly Item[];
  readonly page: number;
  readonly chiefId: string;
  readonly name: (agentId: string) => string;
  readonly questions: readonly AgentQuestion[];
  readonly lastFailure: string | null;
  readonly others: number;
  readonly secret: SecretTest;
}): string {
  const turns = new Map<string, Item[]>();
  for (const item of input.items) {
    if (item.turnId === null) continue;
    const list = turns.get(item.turnId) ?? [];
    list.push(item);
    turns.set(item.turnId, list);
  }
  // Newest first: the order the turns started in, reversed.
  const order = [...turns.keys()].reverse();
  const pages = Math.max(1, Math.ceil(order.length / TURNS_PER_PAGE));
  const page = Math.min(Math.max(1, Math.floor(input.page)), pages);
  const shown = order.slice((page - 1) * TURNS_PER_PAGE, page * TURNS_PER_PAGE);
  const role = input.agent.role.trim() === '' ? '' : ` (${input.agent.role.trim()})`;
  const out: string[] = [
    `${input.agent.name}${role}, now ${input.state}. Its main conversation, newest first, page ${page} of ${pages}:`,
  ];
  if (shown.length === 0) out.push('', 'Nothing yet.');
  for (const turnId of shown) {
    const items = turns.get(turnId) ?? [];
    const asked = items.find((item) => item.kind === 'user');
    const when = new Date((asked ?? items[0])?.at ?? 0).toISOString().slice(0, 16);
    out.push('');
    if (asked !== undefined && asked.kind === 'user') {
      const said = saidOf(asked);
      const text = input.secret(said) ? HIDDEN : clip(said, 300);
      out.push(`[${when}, ${askedBy(asked.origin, input.chiefId, input.name)}] ${text}`);
    } else {
      out.push(`[${when}]`);
    }
    const steps = items.flatMap((item) =>
      item.kind === 'tool' && item.tool.parentItemId === null ? [stepLine(item, input.secret)] : [],
    );
    if (steps.length > 0) {
      const more = steps.length - STEPS_PER_TURN;
      out.push(
        `Steps: ${steps.slice(0, STEPS_PER_TURN).join('; ')}${more > 0 ? `; and ${more} more` : ''}.`,
      );
    }
    for (const item of items) {
      if (item.kind !== 'request') continue;
      const how =
        item.request.state === 'pending' || item.request.state === 'lapsed'
          ? 'waiting'
          : item.request.state === 'answered'
            ? 'answered'
            : 'not answered';
      out.push(`Asked the person: ${clip(item.request.title, 160)} (${how}).`);
    }
    const last = items.filter((item) => item.kind === 'text').at(-1);
    if (last !== undefined && last.kind === 'text' && last.text.trim() !== '') {
      out.push(`Answered: ${input.secret(last.text) ? HIDDEN : clip(last.text, 600)}`);
    }
    const end = items.find((item) => item.kind === 'turnEnd');
    if (end === undefined) out.push('Still running.');
    else if (end.kind === 'turnEnd' && end.summary.status !== 'completed') {
      out.push(
        end.summary.status === 'failed'
          ? `Failed${end.summary.error === null ? '' : `: ${clip(end.summary.error, 200)}`}.`
          : 'Stopped before it finished.',
      );
    }
  }
  const open = input.questions.filter((q) => q.state === 'waiting' || q.state === 'open');
  if (open.length > 0) {
    out.push('', 'Open questions to the person:');
    for (const question of open) {
      const kind = question.kind === 'approval' ? 'asks to be allowed' : 'asks';
      const options =
        question.options.length === 0 ? '' : ` Options: ${question.options.join(', ')}.`;
      out.push(`- ${kind}: ${clip(question.text, 200)}.${options}`);
    }
  }
  if (input.lastFailure !== null) out.push('', `Last failure: ${clip(input.lastFailure, 300)}`);
  if (input.others > 0) {
    out.push(
      '',
      `It also has ${input.others} other conversation${input.others === 1 ? '' : 's'} (routines, rooms) not shown here.`,
    );
  }
  if (page < pages) out.push('', `Older turns: read_agent with page ${page + 1}.`);
  return out.join('\n');
}

// --------------------------------------------------------------- the life

/**
 * Where a task stands, in the words the chief reads it in: handed out,
 * working, waiting on the person, answered, followed up, done, failed. The
 * chain is the task and its follow-ups; the last of them says where it stands.
 */
export function lifeWords(chain: readonly Delegation[], status: AgentStatus | null): string {
  const last = chain.at(-1);
  if (last === undefined) return 'unknown';
  const followed = chain.length - 1;
  const more = followed === 0 ? '' : ` (${followed} follow-up${followed === 1 ? '' : 's'})`;
  switch (last.state) {
    case 'sent':
      return followed === 0 ? 'handed out, not started yet' : `followed up, not started yet${more}`;
    case 'working':
      if (status?.state === 'waiting' && status.threadId === last.toThreadId) {
        return `waiting for the person${more}`;
      }
      if (status?.state === 'limited') return `at its plan limit${more}`;
      return followed === 0 ? 'working' : `followed up, working${more}`;
    case 'replied':
      return `answered${more}`;
    case 'done':
      return `done${more}`;
    case 'failed':
      return `failed${last.error === null ? '' : ` (${last.error})`}${more}`;
    case 'refused':
      return `not taken${last.error === null ? '' : ` (${last.error})`}`;
  }
}

const ENDED_BY: Readonly<Record<Ending['by'], string>> = {
  person: 'the person ended it',
  agent: 'its agent ended it',
  date: 'its last day passed',
  ran: 'it ran once, as it was meant to',
};

/** One ended watch or routine, for the chief of staff to judge whether it still has a use. */
export function endedLine(item: {
  readonly kind: 'watch' | 'routine';
  readonly id: string;
  readonly name: string;
  readonly agent: string;
  readonly ending: Ending;
  readonly why: string | null;
}): string {
  const parts = [
    `- [${item.id}] ${item.kind} "${item.name}" of ${item.agent}`,
    `ended ${new Date(item.ending.at).toISOString().slice(0, 10)}: ${ENDED_BY[item.ending.by]}`,
  ];
  if (item.ending.reason.trim() !== '') parts.push(`because ${item.ending.reason.trim()}`);
  if (item.why !== null && item.why.trim() !== '') parts.push(`it was for: ${item.why.trim()}`);
  return parts.join(' · ');
}
