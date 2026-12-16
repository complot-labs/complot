/**
 * The brief the app writes when a conversation moves from one tool to another (a hand-off at a
 * plan limit, a switch of tool, an agent moved). It is sent as the person's first message to
 * the new tool, but it is the app's words, not theirs: the thread shows it as one quiet line,
 * "Continued from <tool>", with the brief folded behind it.
 *
 * The openings below are the ones `src/host/limits/strings.ts` writes, in every language.
 */

const OPENINGS: readonly RegExp[] = [
  /^I am taking over a task from (.+?), which stopped on its plan limit\./,
  /^This conversation continues here from (.+?)\. Below is where it stands/,
  /^Until now this conversation ran on (.+?)\. Below is where it stands/,
  /^Retomo una tarea de (.+?), que se detuvo en el límite de su plan\./,
  /^Esta conversación sigue aquí desde (.+?)\. Abajo está dónde quedó/,
  /^Hasta ahora esta conversación fue con (.+?)\. Abajo está dónde quedó/,
];

export interface Handoff {
  /** The tool the conversation came from, as the brief names it. */
  readonly from: string;
}

/** The brief's tool, when this message is a hand-off brief; `null` for anything the person wrote. */
export function handoffOf(text: string): Handoff | null {
  const start = text.trimStart();
  for (const opening of OPENINGS) {
    const found = opening.exec(start);
    const from = found?.[1]?.trim();
    if (from !== undefined && from !== '') return { from };
  }
  return null;
}
