import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { describeSession, projectFolder, readEarlierSessions } from './earlier';

const lines = (...rows: unknown[]) => `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`;
const user = (content: unknown, extra: Record<string, unknown> = {}) => ({
  type: 'user',
  message: { role: 'user', content },
  ...extra,
});

let home: string | null = null;
afterEach(() => {
  if (home !== null) rmSync(home, { recursive: true, force: true });
  home = null;
});

describe('Claude Code earlier sessions', () => {
  it('finds a folder the way the tool names it', () => {
    expect(projectFolder('C:\\cfg', 'C:\\dev\\shop-app')).toBe(
      join('C:\\cfg', 'projects', 'C--dev-shop-app'),
    );
  });

  it('names a session by its rename, else its first message, never by the tool’s own lines', () => {
    const head = lines(
      { type: 'summary', summary: 'A summary' },
      user('a note', { isMeta: true }),
      user('<command-name>/clear</command-name>'),
      user([{ type: 'text', text: 'Fix the login form' }]),
    );
    expect(describeSession(head, '')).toEqual({ title: 'Fix the login form' });
    const renamed = head + lines({ type: 'custom-title', customTitle: 'Login' });
    expect(describeSession(renamed, '')).toEqual({ title: 'Login' });
    expect(describeSession(lines(user('only meta', { isMeta: true })), '')).toBeNull();
  });

  it('lists the folder newest first and leaves out sessions with no message', async () => {
    home = mkdtempSync(join(tmpdir(), 'complot-claude-earlier-'));
    const cwd = 'C:\\work\\shop';
    const folder = projectFolder(home, cwd);
    mkdirSync(folder, { recursive: true });
    const write = (name: string, body: string, at: number) => {
      const path = join(folder, name);
      writeFileSync(path, body);
      utimesSync(path, at, at);
    };
    write('11111111-aaaa-4aaa-8aaa-000000000001.jsonl', lines(user('Older work')), 1_700_000_000);
    write(
      '11111111-aaaa-4aaa-8aaa-000000000002.jsonl',
      lines(user('x', { isMeta: true })),
      1_700_000_500,
    );
    // A long session: its first message at the start, its rename at the end.
    const long =
      lines(user('Long start')) +
      lines(
        ...Array.from({ length: 2_000 }, (_, index) => ({
          type: 'assistant',
          n: index,
          pad: 'y'.repeat(40),
        })),
      ) +
      lines({ type: 'custom-title', customTitle: 'Renamed late' });
    write('11111111-aaaa-4aaa-8aaa-000000000003.jsonl', long, 1_700_001_000);
    write('notes.txt', 'not a session', 1_700_002_000);

    const found = await readEarlierSessions(home, cwd);
    expect(found.map((session) => [session.id.slice(-1), session.title])).toEqual([
      ['3', 'Renamed late'],
      ['1', 'Older work'],
    ]);
    expect(found[0]?.updatedAt).toBe(1_700_001_000_000);
    expect(await readEarlierSessions(home, 'C:\\never\\used')).toEqual([]);
  });
});
