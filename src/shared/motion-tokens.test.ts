import { globSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MOTION } from '../renderer/styles/motion';

/**
 * The scripts read their durations from `MOTION`, not from the computed style: this holds the
 * two in step, and holds the section switch to what it may touch.
 */
const read = (file: string): string =>
  readFileSync(join(import.meta.dirname, '../renderer/styles', file), 'utf8');

const tokens = read('tokens.css');

/** Every sheet of the window, comments out. */
const renderer = join(import.meta.dirname, '../renderer');
const sheets = globSync('**/*.css', { cwd: renderer }).map((path) => ({
  file: path.replaceAll('\\', '/'),
  text: readFileSync(join(renderer, path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''),
}));

/** The selectors of a sheet, each nested one written out from its parents. */
function reaches(text: string): string[] {
  const out: string[] = [];
  const parents: string[] = [''];
  let from = 0;
  for (let at = 0; at < text.length; at++) {
    const char = text[at];
    if (char === ';') from = at + 1;
    else if (char === '{') {
      const head = text.slice(from, at).trim().replace(/\s+/g, ' ');
      const parent = parents.at(-1) ?? '';
      const own = head.startsWith('@')
        ? parent
        : head.includes('&')
          ? head.replaceAll('&', parent)
          : `${parent} ${head}`.trim();
      if (!head.startsWith('@')) out.push(own);
      parents.push(own);
      from = at + 1;
    } else if (char === '}') {
      parents.pop();
      from = at + 1;
    }
  }
  return out;
}

/** A list of selectors, one by one: commas inside brackets belong to their selector. */
function split(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let at = 0; at <= list.length; at++) {
    const char = list[at];
    if (char === '(' || char === '[') depth++;
    else if (char === ')' || char === ']') depth--;
    else if (at === list.length || (char === ',' && depth === 0)) {
      out.push(list.slice(from, at).trim());
      from = at + 1;
    }
  }
  return out;
}

/** A selector with each `:is(a, b)` in it written out as a and as b. */
function expand(selector: string): string[] {
  const start = selector.indexOf(':is(');
  if (start < 0) return [selector];
  let end = start + 4;
  for (let depth = 1; depth > 0; end++) {
    if (selector[end] === '(') depth++;
    else if (selector[end] === ')') depth--;
  }
  return split(selector.slice(start + 4, end - 1)).flatMap((one) =>
    expand(`${selector.slice(0, start)}${one}${selector.slice(end)}`),
  );
}

interface Rule {
  readonly selectors: readonly string[];
  /** Its own declarations, without those of the rules inside it. */
  readonly body: string;
}

/** The rules of a sheet, nested ones written out; the frames of an animation are not among them. */
function rules(text: string): Rule[] {
  const out: Rule[] = [];
  const open: { selectors: string[]; body: string; frames: boolean }[] = [
    { selectors: [], body: '', frames: false },
  ];
  let from = 0;
  for (let at = 0; at < text.length; at++) {
    const char = text[at];
    const top = open.at(-1);
    if (top === undefined || (char !== '{' && char !== '}')) continue;
    const chunk = text.slice(from, at);
    from = at + 1;
    if (char === '}') {
      top.body += chunk;
      if (!top.frames && top.selectors.length > 0) out.push(top);
      open.pop();
      continue;
    }
    const cut = chunk.lastIndexOf(';') + 1;
    top.body += chunk.slice(0, cut);
    const head = chunk.slice(cut).trim().replace(/\s+/g, ' ');
    if (head.startsWith('@')) {
      const frames = top.frames || head.startsWith('@keyframes');
      open.push({ selectors: top.selectors, body: '', frames });
      continue;
    }
    const parents = top.selectors.length === 0 ? [''] : top.selectors;
    const selectors = split(head).flatMap((one) =>
      parents.map((up) => (one.includes('&') ? one.replaceAll('&', up) : `${up} ${one}`.trim())),
    );
    open.push({ selectors: selectors.flatMap(expand), body: '', frames: top.frames });
  }
  return out;
}

/** Where the last step of a selector begins: what it styles. */
function subjectAt(selector: string): number {
  let depth = 0;
  let last = 0;
  for (let at = 0; at < selector.length; at++) {
    const char = selector[at];
    if (char === '(' || char === '[') depth++;
    else if (char === ')' || char === ']') depth--;
    else if (depth === 0 && (char === ' ' || char === '>' || char === '+' || char === '~'))
      last = at + 1;
  }
  return last;
}

/** Whether what a selector styles has a name, once what is only excluded (`:not()`) is set aside. */
function named(selector: string): boolean {
  let subject = selector.slice(subjectAt(selector));
  for (let before = ''; before !== subject; ) {
    before = subject;
    subject = subject.replace(/:not\((?:[^()]|\([^()]*\))*\)/g, '');
  }
  return /[.#[]|(^|[\s(,])[a-z]/i.test(subject);
}

/** What a token of movement has when nothing says otherwise: its registered value. */
const registered = new Map(
  [...tokens.matchAll(/@property (--[a-z-]+) \{([^}]*)\}/g)].map(([, name = '', body = '']) => [
    name,
    {
      value: /initial-value:\s*([^;]+);/.exec(body)?.[1]?.trim() ?? '',
      inherits: /inherits:\s*(\w+);/.exec(body)?.[1] !== 'false',
    },
  ]),
);

/** The milliseconds a duration token has in the first rule that sets it (the default one). */
function token(name: string): number {
  const value =
    registered.get(name)?.value ??
    new RegExp(`^\\s*${name}:\\s*([^;]+);`, 'm').exec(tokens)?.[1]?.trim() ??
    '';
  const other = /^var\((--[a-z0-9-]+)\)$/.exec(value)?.[1];
  return other === undefined ? Number.parseFloat(value) : token(other);
}

describe('durations the scripts keep', () => {
  it('are the ones of the tokens', () => {
    expect(MOTION.slide).toBe(token('--dur-slide'));
    expect(MOTION.swap).toBe(token('--dur-swap'));
    expect(MOTION.toastExit).toBe(token('--dur-toast-exit'));
  });

  it('go to nothing under the keyboard, which `slideMs` and `swapMs` say without reading it', () => {
    const byKey = [...tokens.matchAll(/:root[^{}]*\[data-input="key"\][^{}]*&\s*\{([^}]*)\}/g)];
    const all = byKey.map(([, body = '']) => body).join('');
    expect(all).toContain('--dur-slide: 0ms;');
    expect(all).toContain('--dur-swap: 0ms;');
  });

  it('keep the steps of the scale, which a registered value cannot name', () => {
    expect(token('--dur-open')).toBe(token('--dur-2'));
    expect(token('--dur-grow')).toBe(token('--spring-snap-dur'));
    expect(token('--dur-exit')).toBe(token('--dur-1'));
    expect(token('--dur-dialog')).toBe(token('--dur-3'));
    expect(token('--dur-dialog-exit')).toBe(token('--dur-2'));
    expect(token('--dur-slide')).toBe(token('--dur-3'));
    expect(token('--dur-shift')).toBe(token('--dur-2'));
  });
});

describe('the mark of the last input, keyboard or pointer', () => {
  /*
   * It is written on the root and changes with the first shortcut after a press. Whatever it
   * gives to be inherited, or gives to "anything", restyles every element of the window then.
   */
  const marked = sheets.flatMap(({ file, text }) =>
    rules(text).flatMap(({ selectors, body }) =>
      selectors
        .filter((selector) => selector.includes('[data-input="key"]'))
        .map((selector) => ({ file, selector, body })),
    ),
  );

  it('reaches only what has a name, never the root itself', () => {
    expect(marked.length).toBeGreaterThan(2);
    for (const { file, selector } of marked) {
      expect(`${file}: ${selector}`).toMatch(/: :root\S* \S/);
      expect([file, selector, named(selector)]).toEqual([file, selector, true]);
    }
  });

  it('sets nothing on them that what is under them inherits', () => {
    for (const { file, selector, body } of marked) {
      for (const [, name = ''] of body.matchAll(/(?:^|[;\s])([a-z-]+)\s*:/g)) {
        const own =
          /^(transition|animation)(-[a-z]+)*$/.test(name) ||
          registered.get(name)?.inherits === false;
        expect([file, selector, name, own]).toEqual([file, selector, name, true]);
      }
    }
  });

  it('reaches everything that moves: each user of a movement token is in the list of tokens.css', () => {
    const list = /:is\(([^)]*\.shell-sidebar-content[^)]*)\) \{/.exec(tokens)?.[1] ?? '';
    const names = split(list).filter((name) => name !== '');
    expect(names.length).toBeGreaterThan(30);
    /** One name is looked for in what is styled; a path (`.a > .b`) at the end of the selector. */
    const listed = (selector: string): boolean =>
      names.some((name) => {
        const within = name.includes(' ') ? selector : selector.slice(subjectAt(selector));
        const at = within.lastIndexOf(name);
        return at >= 0 && !/[\w-]/.test(within[at + name.length] ?? '');
      });
    const uses = new RegExp(`var\\((${[...registered.keys()].join('|')})\\)`);
    // A frame of an animation resolves its tokens on whoever runs it.
    const frames = new Set(
      sheets.flatMap(({ text }) =>
        [...text.matchAll(/@keyframes ([\w-]+) \{((?:[^{}]*\{[^{}]*\})*)/g)].flatMap(
          ([, name = '', body = '']) => (uses.test(body) ? [name] : []),
        ),
      ),
    );
    expect(frames.size).toBeGreaterThan(4);
    const runs = new RegExp(`animation[\\w-]*:[^;]*\\b(${[...frames].join('|')})\\b`);
    const missing = sheets.flatMap(({ file, text }) =>
      rules(text)
        .filter(({ body }) => uses.test(body) || runs.test(body))
        .flatMap(({ selectors, body }) =>
          selectors.filter((selector) => {
            // One that takes it from its parent goes by the parent.
            const parent = selector.slice(0, subjectAt(selector)).replace(/[\s>]+$/, '');
            return !listed(body.includes('--move: inherit') ? parent : selector);
          }),
        )
        .map((selector) => `${file}: ${selector}`),
    );
    expect(missing).toEqual([]);
  });

  it('is read from the sheets as the browser reads them', () => {
    const [one, two] = rules('.a { --x: 1; & > :is(.b, .c) { color: red; } top: 0; }');
    expect(one).toMatchObject({ selectors: ['.a > .b', '.a > .c'] });
    expect(two?.selectors).toEqual(['.a']);
    expect(two?.body).toContain('--x: 1;');
    expect(two?.body).not.toContain('color');
  });
});

describe('an answer that is being written', () => {
  it('animates none of its words: their ink is a plain colour by their age', () => {
    const text = sheets.map((sheet) => sheet.text).join('\n');
    const rules = [...text.matchAll(/\.th-word\b[^{]*\{([^}]*)\}/g)].map(([, body = '']) => body);
    expect(rules.length).toBeGreaterThan(0);
    // One that runs asks for a picture in every frame of the display, and words come faster than
    // they finish: while an answer was written, one always ran.
    for (const body of rules) expect(body).not.toMatch(/animation|transition|opacity/);
  });
});

describe('a change of section', () => {
  const shell = read('shell.css');
  const crossing = [...shell.matchAll(/([^{}]*\[data-cross[^{}]*)\{([^{}]*)\}/g)];

  it('sets nothing inherited on what it moves: that restyles every element of both sections', () => {
    expect(crossing.length).toBeGreaterThan(4);
    for (const [, , body = ''] of crossing) {
      expect(body).not.toMatch(/(^|[\s;])(pointer-events|color|cursor|--[a-z-]+)\s*:/);
    }
  });

  it('is marked with an attribute no other sheet styles by', () => {
    // One loose rule on the same name, anywhere, and the browser restyles everything under both
    // sections at the start and at the end of every switch.
    const others = sheets.filter(({ file }) => !file.endsWith('styles/shell.css'));
    expect(others.length).toBeGreaterThan(20);
    const users = others.filter(({ text }) => text.includes('data-cross'));
    expect(users.map(({ file }) => file)).toEqual([]);
  });

  it('puts the other one away with its boxes', () => {
    const away = /\.shell-section\[hidden\] > [^{]*\{([^}]*)\}/.exec(shell)?.[1] ?? '';
    expect(away).toContain('content-visibility: hidden');
    expect(read('base.css')).toMatch(
      /\.shell-section\[hidden\] \{[^}]*display: contents !important/,
    );
  });
});

describe('what is styled under a `:has()`', () => {
  /*
   * The browser keeps one list of what every `:has()` of the window may reach. A rule that ends
   * in "anything" or "anything but" makes that list "everything", and then each element that has
   * a `:has()` rule of its own (the conversation, the box, a row) is restyled whole whenever
   * anything inside it comes or goes.
   */
  it('is always named: a class, an attribute or an element', () => {
    const loose = sheets.flatMap(({ file, text }) =>
      reaches(text)
        .filter((selector) => selector.includes(':has(') && !named(selector))
        .map((selector) => `${file}: ${selector}`),
    );
    expect(loose).toEqual([]);
  });

  it('is told apart when it is not', () => {
    expect(named('.chip:has(> .lead:focus-visible) .lead > :not(.cross)')).toBe(false);
    expect(named('.chip:has(.x) > *')).toBe(false);
    expect(named('.chip:has(.x) > :is(img, svg):not(.cross)')).toBe(true);
    expect(named('.stage:has(> .cards) .column')).toBe(true);
    expect(named('.stage:has(> .cards)')).toBe(true);
    expect(reaches('.a:has(.b) { & > :not(.c) { color: red; } }')).toContain(
      '.a:has(.b) > :not(.c)',
    );
  });
});
