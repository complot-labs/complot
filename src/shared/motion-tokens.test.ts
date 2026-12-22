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

/** Whether what a selector styles has a name, once what is only excluded (`:not()`) is set aside. */
function named(selector: string): boolean {
  let depth = 0;
  let last = 0;
  for (let at = 0; at < selector.length; at++) {
    const char = selector[at];
    if (char === '(' || char === '[') depth++;
    else if (char === ')' || char === ']') depth--;
    else if (depth === 0 && (char === ' ' || char === '>' || char === '+' || char === '~'))
      last = at + 1;
  }
  let subject = selector.slice(last);
  for (let before = ''; before !== subject; ) {
    before = subject;
    subject = subject.replace(/:not\((?:[^()]|\([^()]*\))*\)/g, '');
  }
  return /[.#[]|(^|[\s(,])[a-z]/i.test(subject);
}

/** The milliseconds a duration token has in the first rule that sets it (the default one). */
function token(name: string): number {
  const value = new RegExp(`^\\s*${name}:\\s*([^;]+);`, 'm').exec(tokens)?.[1]?.trim() ?? '';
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
    const byKey = /:root\[data-input="key"\]\s*\{([^}]*)\}/.exec(tokens)?.[1] ?? '';
    expect(byKey).toContain('--dur-slide: 0ms;');
    expect(byKey).toContain('--dur-swap: 0ms;');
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
