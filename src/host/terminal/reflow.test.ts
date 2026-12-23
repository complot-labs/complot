import { Terminal } from '@xterm/headless';
import { describe, expect, it } from 'vitest';
import { PTY_PROFILE, REFLOW_CURSOR_LINE } from '../../shared/terminal';

const write = (term: Terminal, text: string): Promise<void> =>
  new Promise((done) => term.write(text, done));

const text = (term: Terminal): string =>
  Array.from(
    { length: term.rows },
    (_, row) => term.buffer.active.getLine(row)?.translateToString(true) ?? '',
  ).join('');

describe('a terminal made narrower and wide again', () => {
  it('keeps the whole line being typed', async () => {
    const term = new Terminal({
      cols: 60,
      rows: 10,
      allowProposedApi: true,
      windowsPty: { ...PTY_PROFILE },
      reflowCursorLine: REFLOW_CURSOR_LINE,
    });
    const line = `PS C:\\work\\storefront> pnpm test ${'checkout '.repeat(12)}--watch`;
    await write(term, line);
    term.resize(24, 10);
    expect(text(term)).toBe(line);
    term.resize(90, 10);
    expect(text(term)).toBe(line);
    term.dispose();
  });
});
