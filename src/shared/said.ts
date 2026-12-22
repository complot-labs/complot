/**
 * Whether words say something a line already said: measured on the words that carry something
 * (small words aside, numbers read the same written either way), one clause at a time. The
 * conversation folds last words that only say again what a notification, a reminder or the end
 * of a routine said; the list of agents shows those lines, never the words they fold.
 */

/**
 * Small words, in English and Spanish, and the words that only say the rest stayed the same:
 * none of them tells the person anything a notification did not.
 */
const SMALL_WORDS = new Set(
  (
    'a an the and or but so to of in on at for from by with as is are was were be been being ' +
    'it its this that these those they them their there here i we you he she his her our your ' +
    'my me us also just still now then than too very all any some no not will would has have ' +
    'had do does did can could should one ones what which who ' +
    'nothing else rest same before again unchanged changed change everything other others ' +
    'stopped stop ended end finished done over new ' +
    'el la los las un uno una unos unas y e o u pero que de del en al con por para es son era fue ' +
    'ser está están estaba se su sus lo le les este esta estos estas eso esto ese esa ya ' +
    'también aún todavía muy hay ha han sin mi tu nos ' +
    'nada más resto demás igual mismo misma mismos antes otra otro otros otras cambió cambio ' +
    'sigue siguen todo todos toda todas ' +
    'dejé paré terminé terminó detuve acabó listo nuevo nuevos nueva nuevas'
  ).split(' '),
);

/** Counts said in words read as the digits a line shows ("three" and "3" say the same). */
const NUMBERS = new Map(
  [
    'two three four five six seven eight nine ten',
    'dos tres cuatro cinco seis siete ocho nueve diez',
  ].flatMap((line) => line.split(' ').map((word, at) => [word, String(at + 2)] as const)),
);

/** The words of a text that carry something: lower case, without the small ones. */
export function contentWords(text: string): string[] {
  return (text.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .map((word) => NUMBERS.get(word) ?? word)
    .filter((word) => !SMALL_WORDS.has(word));
}

/** A text's clauses: what is said between stops. */
const clausesOf = (text: string): string[] => text.split(/[.;:!?¡¿\n]+/u);

/**
 * The words of ending itself, in English and Spanish ("I stopped checking", "no longer",
 * "dejé de revisar"): beside a line that says a routine or a watch ended, they say nothing new.
 */
const ENDING_WORDS = new Set(
  (
    'stopped stopping stop ended ending ends end finished finish done over no longer anymore ' +
    'checking check checks watching watch looking look keeping keep ' +
    'dejé dejo dejar paré parar terminé terminó termina terminar terminada terminado detuve ' +
    'detener acabó acabé ya más revisar revisando reviso mirar mirando vigilar vigilando seguir'
  ).split(' '),
);

/**
 * The words of handing work to an agent, in English and Spanish ("I asked Scout to take this
 * on", "le encargué a Scout"): beside the card of the task handed over, which names the agent
 * and the task, they say nothing new.
 */
export const HANDING_OVER = (
  'asked ask asking take taking took handed hand handing passed pass gave give assigned assign ' +
  'delegated delegate task tasks follow followed following up on over owner ' +
  'pedí pidió pedir encargué encargó encargar encargo encargos tarea tareas pasé pasó pasar ' +
  'di dio dar seguimiento'
).split(' ');

/**
 * The words of offering something to the person ("I suggested a routine", "te propuse un
 * equipo"): beside the card of the offer, which names it and has its two buttons, they say
 * nothing new.
 */
export const OFFERING = (
  'suggested suggest suggesting suggestion proposed propose proposing proposal offered offer ' +
  'team teams agent agents routine routines new card look take accept dismiss ' +
  'sugerí sugirió sugerir sugerencia propuse propuso proponer propuesta ofrecí equipo equipos ' +
  'agente agentes rutina rutinas nuevo nueva tarjeta mirar revisar aceptar descartar'
).split(' ');

/** A number, written in digits or as a word (words are read as digits by `contentWords`). */
const isNumber = (word: string): boolean => /^\d+$/.test(word);

/**
 * Whether words bring something the texts already said did not: one clause of them with at
 * least `ADDS_MIN` words none of those texts had (small words, and words that only say the
 * rest is the same or that it stopped, do not count). Beside the end of a routine or a watch
 * (`ending`), the words of ending and any number count as said too: the line said it ended,
 * and how many it was waiting for.
 */
export function addsTo(text: string, said: readonly string[], ending = false): boolean {
  const known = said.flatMap(contentWords);
  return clausesOf(text).some(
    (clause) =>
      new Set(
        contentWords(clause).filter(
          (word) =>
            !(ending && (ENDING_WORDS.has(word) || isNumber(word))) &&
            !known.some((other) => sameWord(word, other)),
        ),
      ).size >= ADDS_MIN,
  );
}

/** One word said again: the same word, or the same stem ("ships", "shipped"). */
const sameWord = (a: string, b: string): boolean =>
  a === b || (a.length >= 4 && b.length >= 4 && a.slice(0, 4) === b.slice(0, 4));

/** At least this many words the notification did not have make the last words news of their own. */
export const ADDS_MIN = 2;
