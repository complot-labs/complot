import { describe, expect, it } from 'vitest';
import { BlockStream, parseBlocks, visibleText } from './blocks';
import { repairInline, repairTail } from './repair';

/** Answers the way a coding tool writes them. */
const CORPUS: Readonly<Record<string, string>> = {
  plain: `The redirect loop comes from the session check running before the cookie is written.

I moved the check into the callback, so the first request after sign-in already carries the session.`,

  emphasis: `The fix is in **\`src/auth/session.ts\`**: the guard now waits for *both* the token and the profile.

Two things to know, **before you merge**: the cookie name changed (\`sid\` to \`__Host-sid\`), and ~~the old middleware~~ the legacy handler is gone. A snake_case_name and 2 * 3 stay as they are.`,

  lists: `What changed:

1. **Session guard**: waits for the cookie before redirecting.
2. **Callback route**: writes the session, then redirects once.
   - No more double navigation
   - The \`next\` parameter is validated against the allow list
3. Tests for both paths.

Still open:

- [x] Unit tests
- [ ] End-to-end run on Windows
- [ ] Changelog entry`,

  code: `Here is the guard after the change:

\`\`\`ts
export async function requireSession(request: Request): Promise<Session> {
  const session = await readSession(request.headers.get('cookie'));
  if (session === null) throw redirect(\`/sign-in?next=\${encodeURIComponent(request.url)}\`);
  return session;
}
\`\`\`

And the test that covers it:

\`\`\`sh
pnpm vitest run src/auth/session.test.ts
\`\`\`

Both pass.`,

  table: `Timings on this machine, before and after:

| Step | Before | After |
| --- | ---: | ---: |
| Cold start | 1.84 s | 1.12 s |
| First paint | 410 ms | 260 ms |
| \`pnpm test\` | 38 s | 21 s |

The largest win is the lazy import of the highlighter.`,

  links: `See the [migration notes](https://example.com/docs/migrate#sessions) and the [issue](https://example.com/issues/412) for background. The relevant code is in src/auth/session.ts:42 and the handler in \`src/routes/callback.ts\`.

Run \`pnpm dev\` and open <https://localhost:5173/sign-in> to try it.`,

  headings: `## Summary

The tray icon vanished because the handle was released when the window was hidden.

### Root cause

\`destroy()\` ran on *every* hide, not only on quit.

### Fix

Keep the tray for the life of the app, and rebuild the menu when the language changes.

> Note: the icon is still recreated after an Explorer restart, as before.`,

  mixed: `I found three callers:

- \`greet()\` in src/app.ts, the entry point
- \`greet()\` in src/cli.ts, with a **hard-coded** name
- a test in \`tests/greet.test.ts\`

The second one is the bug. Before:

\`\`\`js
console.log(greet('world'));
\`\`\`

After:

\`\`\`js
console.log(greet(process.argv[2] ?? 'world'));
\`\`\`

Nothing else needed a change.`,

  entities: `Use \`&amp;\` in the template, not a bare ampersand: AT&amp;T renders as AT&amp;T there. Escaped \\*stars\\* stay literal, and so does a path like C:\\\\work\\\\notes.`,

  nested: `Plan:

1. Read the layout
   1. \`src/main\`: window and tray
   2. \`src/host\`: sessions
2. Change the greeting

   The function takes a name and returns a string.

3. Run the tests`,
};

function clean(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function shown(source: string, stream: BlockStream): string {
  return clean(visibleText(stream.update(source).map((block) => block.token)));
}

describe('streaming markdown', () => {
  for (const [name, document] of Object.entries(CORPUS)) {
    it(`only ever adds text while "${name}" arrives`, () => {
      const whole = clean(visibleText(parseBlocks(document).map((block) => block.token)));
      const stream = new BlockStream();
      let previous = '';
      for (let cut = 1; cut <= document.length; cut++) {
        const text = shown(document.slice(0, cut), stream);
        if (!whole.startsWith(text)) {
          throw new Error(
            `cut at ${cut} (${JSON.stringify(document.slice(Math.max(0, cut - 24), cut))}) shows ${JSON.stringify(text.slice(-60))}`,
          );
        }
        if (!text.startsWith(previous)) {
          throw new Error(
            `cut at ${cut} (${JSON.stringify(document.slice(Math.max(0, cut - 24), cut))}) took text back: ${JSON.stringify(previous.slice(-40))} then ${JSON.stringify(text.slice(-40))}`,
          );
        }
        previous = text;
      }
      expect(clean(visibleText(stream.finish(document).map((block) => block.token)))).toBe(whole);
    });

    it(`commits the blocks of "${name}" once and keeps them`, () => {
      const stream = new BlockStream();
      const seen = new Map<string, unknown>();
      for (let cut = 1; cut <= document.length; cut += 3) {
        for (const block of stream.update(document.slice(0, cut))) {
          if (block.live) continue;
          const before = seen.get(block.key);
          if (before !== undefined) expect(block).toBe(before);
          seen.set(block.key, block);
        }
      }
      const final = stream.finish(document);
      expect(final.map((block) => block.raw)).toEqual(
        parseBlocks(document).map((block) => block.raw),
      );
      // Blocks that were complete before the end keep their identity through the final read.
      for (const block of final.slice(0, -1)) {
        if (seen.has(block.key)) expect(block).toBe(seen.get(block.key));
      }
    });
  }

  it('reads the same blocks whether the text arrived at once or in pieces', () => {
    for (const document of Object.values(CORPUS)) {
      const stream = new BlockStream();
      for (let cut = 7; cut < document.length; cut += 7) stream.update(document.slice(0, cut));
      const pieces = stream.update(document).map((block) => block.raw.trimEnd());
      const once = parseBlocks(document).map((block) => block.raw.trimEnd());
      expect(pieces).toEqual(once);
    }
  });
});

describe('repairInline', () => {
  const cases: readonly (readonly [string, string])[] = [
    ['**bold', '**bold**'],
    ['**bold ', '**bold** '],
    ['**bold*', '**bold**'],
    ['**', ''],
    ['text **', 'text '],
    ['*it', '*it*'],
    ['*it**', '*it*'],
    ['***both', '***both***'],
    ['**a *b', '**a *b***'],
    ['**a *b* c', '**a *b* c**'],
    ['_under', '_under_'],
    ['snake_case_name', 'snake_case_name'],
    ['2 * 3 = 6', '2 * 3 = 6'],
    ['~~gone', '~~gone~~'],
    ['~~gone~', '~~gone~~'],
    ['`code', '`code`'],
    ['``a ` b', '``a ` b``'],
    ['`', ''],
    ['use `', 'use '],
    ['`a` and `b', '`a` and `b`'],
    ['`**not bold', '`**not bold`'],
    ['[docs', ''],
    ['see [docs]', 'see '],
    ['see [docs](', 'see [docs]()'],
    ['see [docs](https://exam', 'see [docs]()'],
    ['see [docs](https://example.com) and **more', 'see [docs](https://example.com) and **more**'],
    ['![shot](./a', ''],
    ['array[0] is', 'array[0] is'],
    ['trailing \\', 'trailing '],
    ['a <kbd', 'a '],
    ['a < b', 'a < b'],
    ['R&am', 'R'],
    ['**[link', ''],
  ];
  for (const [input, output] of cases) {
    it(`${JSON.stringify(input)} becomes ${JSON.stringify(output)}`, () => {
      expect(repairInline(input)).toBe(output);
    });
  }
});

describe('repairTail', () => {
  it('holds back a marker that has nothing after it', () => {
    expect(repairTail('Some text\n-')).toBe('Some text\n');
    expect(repairTail('Some text\n---')).toBe('Some text\n');
    expect(repairTail('Intro\n\n1.')).toBe('Intro\n\n');
    expect(repairTail('Intro\n\n#')).toBe('Intro\n\n');
    expect(repairTail('Intro\n\n> ')).toBe('Intro\n\n');
    expect(repairTail('Intro\n\n``')).toBe('Intro\n\n');
  });

  it('leaves an open fence alone and hides half a closing fence', () => {
    expect(repairTail('```ts\nconst a = **1')).toBe('```ts\nconst a = **1');
    expect(repairTail('```ts\nconst a = 1;\n``')).toBe('```ts\nconst a = 1;\n');
    expect(repairTail('```ts\nconst a = 1;\n```')).toBe('```ts\nconst a = 1;\n```');
  });

  it('shows the language of a fence only once its line is whole', () => {
    expect(repairTail('```t')).toBe('```');
    expect(repairTail('```ts\n')).toBe('```ts\n');
  });

  it('gives a header row its rule so the table starts as a table', () => {
    expect(repairTail('| Step | Bef')).toBe('| Step | Bef |\n| --- | --- |\n');
    expect(repairTail('| Step | Before |\n| --')).toBe('| Step | Before |\n| --- | --- |\n');
    expect(repairTail('| Step | Before |\n| --- | --- |\n| Cold **st')).toBe(
      '| Step | Before |\n| --- | --- |\n| Cold **st**',
    );
    expect(repairTail('Text\n\n|')).toBe('Text\n');
  });

  it('repairs only the item that is open in a list', () => {
    expect(repairTail('- **done** item\n- **open')).toBe('- **done** item\n- **open**');
    expect(repairTail('- one\n- [')).toBe('- one\n');
    expect(repairTail('- [ ] todo **x')).toBe('- [ ] todo **x**');
  });
});
