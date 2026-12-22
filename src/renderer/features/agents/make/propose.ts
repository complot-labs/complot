/**
 * An agent from one sentence: the app proposes who it is and how it works, in plain code, and the
 * person changes what they like before it is made (docs/design.md §5.10, "Making an agent").
 */
import { AGENT_COLORS, type Agent, type AgentColor } from '../../../../shared/agents';
import type { Language } from '../../../../shared/i18n';
import { BODY_IDS, type BodyId } from '../../motif/face/bodies';
import { formatSeed, parseSeed } from '../../motif/face/recipe';
import { type Kind, kindOf, LOOKS, NAMES } from './kinds';
import { makeStrings } from './strings';

/** Room for a job on one line of the header. */
const MOST_ROLE = 64;

/** How a request opens, before what it asks: "I want it to", "quiero que", "por favor". */
const OPENING =
  /^(?:(?:please|por favor)[,\s]+)?(?:(?:i(?:['’]d| would)? (?:want|need|like)(?: you| it| an agent| someone)? to|it should|should|you|can you|could you|an agent (?:that|to)|someone (?:that|who|to)|help me(?: to)?|quiero (?:que |un agente que )?|necesito (?:que |un agente que )?|que |debe |un agente que |alguien que |ayudame a |ayúdame a )\s*)/i;

/** Where the first thing asked ends and what comes with it begins. */
const NEXT =
  /(?:[.;:!?\n]|,\s|\s[-–—]\s|\s(?:and|then|so that|so i|y|e|luego|para que|para)\s(?=\p{L}))/iu;

/** The job in the person's own words: what the sentence asks first, on one line. */
export function roleFrom(sentence: string): string {
  const said = sentence.trim().replace(OPENING, '').trim();
  const end = said.search(NEXT);
  // "Search and compare prices": two words before the join say nothing by themselves.
  const first =
    end < 0 || said.slice(0, end).trim().split(/\s+/).length < 3 ? said : said.slice(0, end);
  const line = (first.split('\n')[0] ?? '').replace(/[\s.,;:!?]+$/, '').trim();
  const short =
    line.length <= MOST_ROLE
      ? line
      : line
          .slice(0, MOST_ROLE)
          .replace(/\s+\S*$/, '')
          .replace(/[\s,;:]+$/, '');
  return `${short.charAt(0).toLocaleUpperCase()}${short.slice(1)}`;
}

/** The kind's own name while it is free, else the next of the list, else that name with a number. */
export function nameFor(kind: Kind, agents: readonly Pick<Agent, 'name'>[]): string {
  const taken = new Set(agents.map((agent) => agent.name.trim().toLowerCase()));
  const own = LOOKS[kind].name;
  const at = NAMES.indexOf(own as (typeof NAMES)[number]);
  const free = NAMES.map((_, step) => NAMES[(at + step) % NAMES.length] as string).find(
    (name) => !taken.has(name.toLowerCase()),
  );
  if (free !== undefined) return free;
  for (let n = 2; ; n++) if (!taken.has(`${own} ${n}`.toLowerCase())) return `${own} ${n}`;
}

/** The kind's own body while no agent has it, else the next one nobody has: told apart by shape. */
function freeBody(agents: readonly Pick<Agent, 'faceSeed'>[], own: BodyId): BodyId {
  const used = new Set(agents.map((agent) => parseSeed(agent.faceSeed).body));
  const at = BODY_IDS.indexOf(own);
  return (
    BODY_IDS.map((_, step) => BODY_IDS[(at + step) % BODY_IDS.length] as BodyId).find(
      (body) => !used.has(body),
    ) ?? own
  );
}

/** The kind's own color while no agent wears it, else one no agent wears, so a face is told apart. */
function freeColor(agents: readonly Pick<Agent, 'color'>[], own: AgentColor): AgentColor {
  const order: readonly AgentColor[] = [
    'blue',
    'green',
    'violet',
    'amber',
    'pink',
    'teal',
    'orange',
    'indigo',
    'red',
    'slate',
  ];
  const used = new Set(agents.map((agent) => agent.color));
  if (!used.has(own)) return own;
  return (
    order.find((color) => !used.has(color)) ??
    (AGENT_COLORS[agents.length % AGENT_COLORS.length] as AgentColor)
  );
}

/** What the agent is told: the person's words as they wrote them, then the one rule of its kind. */
export function instructionsFrom(sentence: string, language: Language): string {
  const said = sentence.trim();
  if (said === '') return '';
  return `${said}\n\n${makeStrings[language][`${kindOf(said)}Rule`]}`;
}

/** Who the words call for: everything of a new agent that the app offers and the person may change. */
export interface Proposal {
  readonly name: string;
  readonly role: string;
  readonly instructions: string;
  readonly face: { readonly seed: string; readonly color: AgentColor };
}

export interface ProposeWith {
  /** The words are a ready agent's own instructions, which go as they are. */
  readonly given: boolean;
  readonly language: Language;
  /** The eyes and the lean of its character: one for the whole time the form is open. */
  readonly variation: string;
}

/**
 * Who a sentence calls for among the agents there are: its name, its body and its color are ones
 * nobody has. What was `sent` stands instead of it, whatever the list becomes: the agent just
 * made is in the list before the form is gone, and its own name would then count as taken.
 */
export function proposalOf(
  sent: Proposal | null,
  sentence: string,
  agents: readonly Pick<Agent, 'name' | 'color' | 'faceSeed'>[],
  { given, language, variation }: ProposeWith,
): Proposal {
  if (sent !== null) return sent;
  const kind = kindOf(sentence);
  return {
    name: nameFor(kind, agents),
    role: roleFrom(sentence),
    instructions: given ? sentence : instructionsFrom(sentence, language),
    face: {
      seed: formatSeed(freeBody(agents, LOOKS[kind].body), variation),
      color: freeColor(agents, LOOKS[kind].color),
    },
  };
}

/** Three things to hand over first, each sent as it reads. */
export function firstAsks(kind: Kind, language: Language): readonly string[] {
  const words = makeStrings[language];
  return [words[`${kind}1`], words[`${kind}2`], words[`${kind}3`]];
}
