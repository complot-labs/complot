import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { DeskLayout } from '../../shared/desk';
import { claudeHolds, claudeSession, promptsBetween, sentTo } from './conversations';
import { Helps } from './help';
import { installProgram, joinPaths, pathFrom } from './install';
import { cleanLayout, parseLayout } from './layout';
import { openCodeId, programAt, TOOL_SPECS } from './tools';

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'complot-desk-units-'));
  made.push(dir);
  return dir;
};
const put = (file: string, text: string): void => {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, text);
};

const A = '01a29f84-f283-7902-9863-e5b3864f71fa';
const B = '01a29f85-7973-70a3-94f9-7a2a885ab82a';

describe('how each tool is started', () => {
  // The lines of each installed version's own help that decide it (2026-12-22).
  const HELP = {
    claude: '  --session-id <uuid>   Use a specific session ID for the conversation',
    codex: '      --no-daemon\n          Run without the shared background server',
    antigravity: '  --no-server    Run with an embedded language server instead of a shared server',
    opencode:
      '  --standalone            Run with a private server instead of the background service\n' +
      '  --session, -s string    Session ID to continue, or to create if it does not exist',
    grok: '  -s, --session-id <SESSION_ID>\n          Use a specific session UUID for a new conversation',
    cursor: '  --resume [chatId]\n--new-session-id <uuid>',
    pi: '  --session-id <id>',
  } as const;

  it('gives a new conversation its id where the tool takes one, and nothing of its own stays', () => {
    const start = (tool: keyof typeof HELP) => TOOL_SPECS[tool].launch(HELP[tool], null);
    for (const tool of ['claude', 'grok', 'cursor', 'pi', 'opencode'] as const) {
      const { args, conversation } = start(tool);
      expect(conversation).not.toBeNull();
      expect(args.at(-1)).toBe(conversation);
    }
    expect(start('codex')).toEqual({ args: ['--no-daemon'], conversation: null });
    expect(start('antigravity')).toEqual({ args: ['--no-server'], conversation: null });
    expect(start('opencode').args[0]).toBe('--standalone');
  });

  it("goes on with one by the tool's own resume", () => {
    const go = (tool: keyof typeof HELP) => TOOL_SPECS[tool].launch(HELP[tool], A).args;
    expect(go('claude')).toEqual(['--resume', A]);
    expect(go('codex')).toEqual(['resume', A, '--no-daemon']);
    expect(go('antigravity')).toEqual(['--no-server', '--conversation', A]);
    expect(go('opencode')).toEqual(['--standalone', '--session', A]);
    expect(go('grok')).toEqual(['--resume', A]);
    expect(go('cursor')).toEqual(['--resume', A]);
    expect(go('pi')).toEqual(['--session', A]);
  });

  it('passes no switch an older version does not list', () => {
    for (const spec of Object.values(TOOL_SPECS)) {
      expect(spec.launch('', null)).toEqual({ args: [], conversation: null });
    }
    // One that takes an id only to continue is not given one to begin with.
    const old = '  --session, -s string    Session ID to continue';
    expect(TOOL_SPECS.opencode.launch(old, null).conversation).toBeNull();
  });

  it("reads the id in the tool's own words on its way out", () => {
    const read = (tool: keyof typeof HELP, line: string) => TOOL_SPECS[tool].resumeId(line);
    expect(read('claude', `claude --permission-mode default --resume ${A}`)).toBe(A);
    expect(read('codex', `codex resume ${A}`)).toBe(A);
    expect(read('codex', 'Or run codex resume --all and select Stub thread name.')).toBeNull();
    expect(read('opencode', 'Continue  opencode -s ses_d607946a1ffeCXGJRo6xeuc9v1')).toBe(
      'ses_d607946a1ffeCXGJRo6xeuc9v1',
    );
    expect(read('antigravity', `agy --conversation=${A}`)).toBe(A);
    expect(read('grok', `grok --resume ${A}`)).toBe(A);
    expect(read('cursor', `To resume this session: agent --resume=${A}`)).toBe(A);
    expect(read('pi', `pi --session ${A} -t read,grep`)).toBe(A);
    expect(read('claude', 'claude --resume "$(rm -rf /)"')).toBeNull();
  });

  it("orders OpenCode's sessions as its own ids do", () => {
    const id = openCodeId(Date.parse('2026-12-22T20:52:20Z'));
    expect(id).toMatch(/^ses_d6079385f[0-9a-f]{3}[A-Za-z0-9]{14}$/);
    expect(openCodeId(2000) < openCodeId(1000)).toBe(true);
  });

  it('starts the native program, never a launcher', () => {
    expect(programAt('cursor', 'C:\\c\\versions\\1\\node.exe').before).toEqual([
      'C:\\c\\versions\\1\\index.js',
      '--disable-auto-update',
    ]);
    const npm = 'C:\\npm\\node_modules\\@openai\\codex\\bin\\codex.exe';
    expect(programAt('codex', npm).env).toEqual({ CODEX_MANAGED_BY_NPM: '1' });
    expect(programAt('codex', 'C:\\codex\\codex.exe').env).toBeUndefined();
  });

  it('asks each version for its help once, over restarts, and again once it changed', async () => {
    const dir = scratch();
    const file = join(dir, 'tool.exe');
    put(file, 'one');
    let asked = 0;
    const run = async () => `--switch${++asked}`;
    const program = { file, before: [] };
    const helps = new Helps(dir, run);
    expect(await Promise.all([helps.of('grok', program), helps.of('grok', program)])).toEqual([
      '--switch1',
      '--switch1',
    ]);
    expect(await new Helps(dir, run).of('grok', program)).toBe('--switch1');
    put(file, 'another');
    expect(await new Helps(dir, run).of('grok', program)).toBe('--switch2');
    // A tool that only complained is asked again the next time.
    expect(await new Helps(dir, async () => 'no').of('codex', program)).toBe('');
    expect(new Helps(dir, run).has('codex', program)).toBe(false);
  });
});

describe('the conversation a message went to', () => {
  const at = (conversation: string, from: number) => ({ conversation, from, to: from });

  it('is the only one logged then, or one of the terminal it is in; else it is not known', () => {
    const none = new Set<string>();
    expect(sentTo([], A, none)).toBeNull();
    expect(sentTo([at(B, 1), at(B, 2)], A, none)).toBe(B);
    expect(sentTo([at(A, 1), at(B, 1)], A, none)).toBe(A);
    expect(sentTo([at(A, 1), at(B, 1)], null, none)).toBe('unknown');
    expect(sentTo([at(A, 1), at(B, 1)], null, new Set([A]))).toBe(B);
    // Alone in the log, it is that one, also when a thread had it before.
    expect(sentTo([at(A, 1)], null, new Set([A]))).toBe(A);
  });

  it("is read from each tool's own log, by its moment and its folder", async () => {
    const home = scratch();
    const env = { USERPROFILE: home };
    const now = Date.parse('2026-12-22T21:00:20.500Z');
    put(
      join(home, '.codex', 'history.jsonl'),
      [
        '{"session_id":"old","ts":1,"text":"x"}',
        'not json',
        `{"session_id":"${A}","ts":${Math.floor(now / 1000)},"text":"x"}`,
        '{"session_id":"--bad id","ts":',
      ].join('\n'),
    );
    put(
      join(home, '.grok', 'sessions', encodeURIComponent('C:\\w\\shop'), 'prompt_history.jsonl'),
      `{"timestamp":"2026-12-22T21:00:20.893250600Z","session_id":"${B}","prompt":"x"}\n`,
    );
    put(
      join(home, '.gemini', 'antigravity-cli', 'history.jsonl'),
      [
        `{"display":"x","timestamp":${now},"workspace":"C:\\\\w\\\\shop"}`,
        `{"display":"x","timestamp":${now},"workspace":"c:/w/shop","conversationId":"${A}"}`,
        `{"display":"x","timestamp":${now},"workspace":"C:\\\\w\\\\other","conversationId":"${B}"}`,
      ].join('\n'),
    );
    const read = async (tool: 'codex' | 'grok' | 'antigravity' | 'opencode', around = now) =>
      (await promptsBetween(tool, env, 'C:\\w\\shop', around - 1500, around + 2500)).map(
        (record) => record.conversation,
      );
    expect(await read('codex')).toEqual([A]);
    expect(await read('codex', now + 60_000)).toEqual([]);
    expect(await read('grok')).toEqual([B]);
    expect(await read('antigravity')).toEqual([A]);
    expect(await read('opencode')).toEqual([]);
  });

  it('is what Claude Code keeps for its own running program', async () => {
    const home = scratch();
    const env = { USERPROFILE: home };
    put(join(home, '.claude', 'sessions', '42.json'), `{"pid":42,"sessionId":"${A}"}`);
    put(join(home, '.claude', 'sessions', '43.json'), `{"pid":7,"sessionId":"${A}"}`);
    expect(await claudeSession(env, 42)).toBe(A);
    expect(await claudeSession(env, 43)).toBeNull();
    expect(await claudeSession(env, 44)).toBeNull();
    put(join(home, '.claude', 'projects', 'C--w-shop-2', `${A}.jsonl`), '{}');
    expect(await claudeHolds(env, 'C:\\w\\shop 2', A)).toBe(true);
    expect(await claudeHolds(env, 'C:\\w\\shop 2', B)).toBe(false);
    // An account of the person's own has its own.
    const moved = { ...env, CLAUDE_CONFIG_DIR: join(home, 'second') };
    expect(await claudeSession(moved, 42)).toBeNull();
  });
});

describe('an install', () => {
  it("runs the maker's line apart and tells the PATH it left", () => {
    const { args } = installProgram("irm 'https://x.test/i?a=1' | iex");
    expect(args.at(-1)).toContain("-Command 'irm ''https://x.test/i?a=1'' | iex'");
    expect(pathFrom('Administrator: complot-path:C:\\a;C:\\b')).toBe('C:\\a;C:\\b');
    expect(pathFrom('npm')).toBeNull();
    expect(joinPaths('C:\\a\\;D:\\b', 'c:\\A;C:\\new;;%X%\\bin;C:\\new\\')).toBe(
      'C:\\a\\;D:\\b;C:\\new',
    );
  });
});

describe('a layout', () => {
  const page = (tree: DeskLayout['pages'][number]['tree'], focus: string | null = null) => ({
    tree,
    auto: false,
    focus,
  });

  it('is checked at the door', () => {
    const good = { pages: [page({ dir: 'row', kids: ['a', 'b'], sizes: [1, 2] })], at: 0 };
    expect(parseLayout(good)).toEqual(good);
    expect(parseLayout({ pages: [], at: 0 })).toEqual({ pages: [], at: 0 });
    const bad: unknown[] = [
      null,
      { pages: 'a', at: 0 },
      { pages: [page({ dir: 'row', kids: ['a', 'b'], sizes: [1] })], at: 0 },
      { pages: [page({ dir: 'row', kids: ['a', 'b'], sizes: [1, 0] })], at: 0 },
      { pages: [page({ dir: 'up' as 'row', kids: ['a'], sizes: [1] })], at: 0 },
      { pages: [page('')], at: 0 },
      { pages: [page('a')], at: -1 },
      { pages: Array.from({ length: 21 }, () => page('a')), at: 0 },
      {
        pages: [
          page({
            dir: 'row',
            kids: Array.from({ length: 13 }, (_, i) => `k${i}`),
            sizes: Array.from({ length: 13 }, () => 1),
          }),
        ],
        at: 0,
      },
    ];
    for (const layout of bad) expect(() => parseLayout(layout)).toThrow();
  });

  it('keeps where the hidden ones stood, and forgets the ones that are gone', () => {
    const spot = { leaf: 'b', tree: { dir: 'row' as const, kids: ['a', 'b'], sizes: [1, 2] } };
    const whole = { ...spot, left: 'a', auto: false, at: 0 };
    const good = { pages: [page('a')], at: 0, hidden: [whole, { ...whole, left: null }] };
    expect(parseLayout(good)).toEqual(good);
    for (const bad of [{ ...whole, left: 3 }, { ...whole, at: -1 }, { ...whole, tree: '' }, 'b']) {
      expect(() => parseLayout({ ...good, hidden: [bad] })).toThrow();
    }
    expect(() => parseLayout({ ...good, hidden: 'b' })).toThrow();
    expect(cleanLayout({ ...good, hidden: [whole] }, () => true).hidden).toEqual([whole]);
    expect(cleanLayout({ ...good, hidden: [whole] }, (leaf) => leaf !== 'b')).toEqual({
      pages: [page('a', 'a')],
      at: 0,
    });
  });

  it('loses the leaves that are gone, the splits left with one, the pages left with none', () => {
    const layout: DeskLayout = {
      pages: [
        page('gone'),
        page(
          {
            dir: 'row',
            kids: ['a', { dir: 'col', kids: ['gone', 'b'], sizes: [1, 1] }],
            sizes: [3, 1],
          },
          'gone',
        ),
        page('a'),
      ],
      at: 2,
    };
    expect(cleanLayout(layout, (leaf) => leaf !== 'gone')).toEqual({
      pages: [page({ dir: 'row', kids: ['a', 'b'], sizes: [3, 1] }, 'a')],
      at: 0,
    });
    expect(cleanLayout(layout, () => false)).toEqual({ pages: [], at: 0 });
  });
});
