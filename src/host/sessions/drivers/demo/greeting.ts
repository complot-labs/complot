/**
 * The demo tool's answer to the chief's "Greet the person" request: a hello
 * for the moment, one line on how things stand, and the first facts as items
 * that cite their tags. Deterministic, and only from the quoted facts, so a
 * scripted run shows exactly what a well-behaved chief would write.
 */

interface Fact {
  readonly tag: string;
  readonly text: string;
}

const HELLO = {
  en: { morning: 'Good morning.', afternoon: 'Good afternoon.', evening: 'Good evening.' },
  es: { morning: 'Buenos días.', afternoon: 'Buenas tardes.', evening: 'Buenas noches.' },
} as const;

function stateLine(language: 'en' | 'es', count: number, older: number): string {
  if (language === 'es') {
    if (count === 0) {
      return older > 0
        ? `Nada nuevo; ${older === 1 ? 'una cosa de antes sigue' : `${older} cosas de antes siguen`} pendiente${older === 1 ? '' : 's'}.`
        : 'Nada nuevo pendiente; todo en calma.';
    }
    return count === 1 ? 'Hay una cosa para hoy.' : `Hay ${count} cosas para hoy.`;
  }
  if (count === 0) {
    return older > 0
      ? `Nothing new; ${older === 1 ? 'one thing from before still waits' : `${older} things from before still wait`}.`
      : 'Nothing new needs you; all is quiet.';
  }
  return count === 1 ? 'One thing is worth a look.' : `${count} things are worth a look.`;
}

/** The greeting's words, when the prompt is the chief's request to greet; otherwise `null`. */
export function demoGreeting(prompt: string): string | null {
  const lines = prompt.split(/\r?\n/);
  if (!(lines[0] ?? '').startsWith('Greet the person.')) return null;
  const language = /Write in Spanish/.test(prompt) ? 'es' : 'en';
  const part = /it is (morning|afternoon|evening)/.exec(prompt)?.[1] ?? 'morning';
  const back = /came back after/.test(prompt);
  const facts: Fact[] = [];
  let older = 0;
  for (const line of lines) {
    const fact = /^> \[(\d+)\] (.*)$/.exec(line);
    if (fact !== null) facts.push({ tag: fact[1] as string, text: fact[2] as string });
    const before = /^> \((\d+) from before still wait/.exec(line);
    if (before !== null) older = Number(before[1]);
  }
  const hello = back
    ? language === 'es'
      ? 'Hola de nuevo.'
      : 'Welcome back.'
    : HELLO[language][part as keyof (typeof HELLO)['en']];
  const shown = facts.slice(0, 3);
  return [
    hello,
    stateLine(language, shown.length, older),
    ...shown.map((fact) => `- ${fact.text.split(':')[0]} [${fact.tag}]`),
  ].join('\n');
}
