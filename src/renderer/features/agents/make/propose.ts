/**
 * An agent from one sentence: the app proposes who it is and how it works, in plain code, and the
 * person changes what they like before it is made (docs/design.md §5.10, "Making an agent").
 */
import type { Agent } from '../../../../shared/agents';
import type { Language } from '../../../../shared/i18n';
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

/** What the agent is told: the person's words as they wrote them, then the one rule of its kind. */
export function instructionsFrom(sentence: string, language: Language): string {
  const said = sentence.trim();
  if (said === '') return '';
  return `${said}\n\n${makeStrings[language][`${kindOf(said)}Rule`]}`;
}

/** Three things to hand over first, each sent as it reads. */
export function firstAsks(kind: Kind, language: Language): readonly string[] {
  const words = makeStrings[language];
  return [words[`${kind}1`], words[`${kind}2`], words[`${kind}3`]];
}
