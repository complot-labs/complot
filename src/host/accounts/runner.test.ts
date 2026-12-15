/**
 * The sign-in runner against the stand-in sign-in program (`scripts/lib/standin-signin.mjs`),
 * started for real, hidden, by its PID: what the person must see arrives as it is printed, an
 * answer reaches the program, and a sign-in that cannot be answered or never ends stops with
 * everything it started.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { homeEnvironment } from './plans';
import { type SignInView, startSignIn } from './runner';

const STAND_IN = resolve(__dirname, '../../../scripts/lib/standin-signin.mjs');
const folders: string[] = [];

function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'complot-signin-'));
  folders.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function run(kind: string, dir: string, options: { limitMs?: number; deafMs?: number } = {}) {
  const views: SignInView[] = [];
  const process_ = startSignIn(
    { file: process.execPath, args: [STAND_IN, kind, dir] },
    {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } as Record<string, string>,
      limitMs: options.limitMs ?? 30_000,
      quietMs: 150,
      ...(options.deafMs === undefined ? {} : { deafMs: options.deafMs }),
      onView: (view) => views.push(view),
    },
  );
  return { process: process_, views };
}

async function until<T>(read: () => T | null | undefined, ms = 10_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const value = read();
    if (value !== null && value !== undefined) return value;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((done) => setTimeout(done, 50));
  }
}

describe('startSignIn', () => {
  it('shows the page the tool names, and ends well once the browser part is done', async () => {
    const dir = folder();
    const { process: signIn, views } = run('page', dir);
    const view = await until(() => views.find((entry) => entry.url !== null));
    expect(view.url).toBe('https://auth.example.com/authorize?client=standin&state=7f3a');
    expect(view.question).toBeNull();
    writeFileSync(join(dir, 'approve'), '');
    expect(await signIn.ended).toEqual({ code: 0, how: 'exit', error: null });
    expect(existsSync(join(dir, 'account.json'))).toBe(true);
  }, 20_000);

  it('shows a one-time code beside its page', async () => {
    const dir = folder();
    const { process: signIn, views } = run('code', dir);
    const view = await until(() => views.find((entry) => entry.code !== null));
    expect(view).toMatchObject({ url: 'https://auth.example.com/device', code: 'WDJB-MJHT' });
    writeFileSync(join(dir, 'approve'), '');
    expect((await signIn.ended).code).toBe(0);
  }, 20_000);

  it('asks the tool’s own question and types the chosen answer to it', async () => {
    const dir = folder();
    const { process: signIn, views } = run('choice', dir);
    const asked = await until(() => views.find((entry) => entry.question !== null)?.question);
    expect(asked.choices.map((choice) => choice.label)).toEqual([
      'Subscription account',
      'Console account',
    ]);
    signIn.answer('2');
    await until(() => views.find((entry) => entry.url !== null));
    expect(views[views.length - 1]?.question).toBeNull();
    writeFileSync(join(dir, 'approve'), '');
    expect((await signIn.ended).code).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, 'account.json'), 'utf8')).plan).toBe('Console');
  }, 20_000);

  it('picks from a list moved with the arrows', async () => {
    const dir = folder();
    const { process: signIn, views } = run('list', dir);
    const asked = await until(() => views.find((entry) => entry.question !== null)?.question);
    signIn.answer(asked.choices[1]?.answer ?? '');
    await until(() => views.find((entry) => entry.url !== null));
    expect(readFileSync(join(dir, 'calls.txt'), 'utf8')).toContain('picked second');
    await signIn.stop();
  }, 20_000);

  it('types Enter for a tool that only waits for it, and keeps waiting quietly after', async () => {
    const dir = folder();
    const { process: signIn, views } = run('enter', dir, { deafMs: 300 });
    const asked = await until(() => views.find((entry) => entry.question !== null)?.question);
    expect(asked.enter).toBe(true);
    signIn.answer('');
    await until(() => views.find((entry) => entry.url !== null));
    // Silence after Enter is the browser's wait, not a deaf tool.
    await new Promise((done) => setTimeout(done, 600));
    writeFileSync(join(dir, 'approve'), '');
    expect((await signIn.ended).how).toBe('exit');
  }, 20_000);

  it('ends a tool that says it needs a terminal, and one that never reads what is typed', async () => {
    const tty = run('tty', folder());
    expect((await tty.process.ended).how).toBe('terminal');
    const deaf = run('deaf', folder(), { deafMs: 400 });
    const asked = await until(() => deaf.views.find((entry) => entry.question !== null)?.question);
    deaf.process.answer(asked.choices[0]?.answer ?? '');
    expect((await deaf.process.ended).how).toBe('terminal');
  }, 20_000);

  it('reports a failure with its exit code and keeps what it printed', async () => {
    const { process: signIn } = run('fail', folder());
    expect(await signIn.ended).toEqual({ code: 1, how: 'exit', error: null });
    expect(signIn.output()).toContain('did not answer (503)');
  }, 20_000);

  it('stops a sign-in that never ends at its limit, and on Cancel', async () => {
    const limited = run('hang', folder(), { limitMs: 500 });
    expect((await limited.process.ended).how).toBe('timeout');
    const cancelled = run('hang', folder());
    // Once its output rests, the tool is told to be waiting, with nothing to show.
    await until(() => cancelled.views[0]);
    expect(cancelled.views).toEqual([{ url: null, code: null, question: null }]);
    expect(cancelled.process.output()).toContain('Waiting');
    await cancelled.process.stop();
    expect((await cancelled.process.ended).how).toBe('stopped');
  }, 20_000);

  it('what the tools really print: each one’s page, whole, and only Claude Code asks', async () => {
    // The recorded sign-ins of 2026-12-15 (`scripts/lib/signin-shapes.json`), read as the app reads
    // them: the address the person is given, whole, and the one question a tool waits on.
    const pages: Record<string, RegExp> = {
      claude: /^https:\/\/claude\.ai\/oauth\/authorize\?R4nd0mS3ss10nT0k3nStandIn_\w+$/,
      codex: /^https:\/\/auth\.openai\.com\/oauth\/authorize\?.*&originator=codex_cli_rs$/,
      grok: /^https:\/\/auth\.x\.ai\/oauth2\/authorize\?.*&referrer=grok-build$/,
      cursor: /^https:\/\/cursor\.com\/loginDeepControl\?.*&redirectTarget=cli$/,
      antigravity: /^https:\/\/accounts\.google\.com\/o\/oauth2\/auth\?.*&state=STANDIN$/,
    };
    for (const [kind, page] of Object.entries(pages)) {
      const { process: signIn, views } = run(kind, folder());
      const view = await until(() => views.find((entry) => entry.url !== null));
      // Its output rests: what the app shows while the tool waits.
      await new Promise((done) => setTimeout(done, 400));
      const now = views[views.length - 1] ?? view;
      expect(now.url, kind).toMatch(page);
      expect(now.code, kind).toBeNull();
      if (kind === 'claude') {
        expect(now.question).toEqual({
          text: 'Paste code here if prompted >',
          choices: [],
          secret: false,
          enter: false,
        });
      } else {
        expect(now.question, kind).toBeNull();
      }
      await signIn.stop();
    }
  }, 30_000);

  it('keeps the field when the tool refuses a pasted code, and takes the next one', async () => {
    const dir = folder();
    const { process: signIn, views } = run('claude', dir);
    await until(() => views.find((entry) => entry.question !== null)?.question);
    signIn.answer('not the whole code');
    // The tool says why on its error stream and reads the next line without asking again.
    const again = await until(
      () =>
        views.findLast((entry) => entry.question?.text.startsWith("That doesn't") === true)
          ?.question,
    );
    expect(again).toEqual({
      text: "That doesn't look like the full code. Copy all of it, including the # in the middle.",
      choices: [],
      secret: false,
      enter: false,
    });
    signIn.answer('abc#def');
    expect((await signIn.ended).code).toBe(0);
    expect(readFileSync(join(dir, 'calls.txt'), 'utf8')).toBe(
      'start claude\nanswer text\nanswer text\n',
    );
  }, 20_000);

  it('an added Antigravity account signs in inside its home only with both variables', async () => {
    const start = (home: Record<string, string>) => {
      const dir = folder();
      const env: Record<string, string> = { ...process.env, ELECTRON_RUN_AS_NODE: '1' } as Record<
        string,
        string
      >;
      for (const name of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'GROK_HOME', 'ANTIGRAVITY_GEMINI_DIR'])
        delete env[name];
      delete env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE;
      const views: SignInView[] = [];
      const signIn = startSignIn(
        { file: process.execPath, args: [STAND_IN, 'antigravity', dir] },
        { env: { ...env, ...home }, limitMs: 30_000, quietMs: 150, onView: (v) => views.push(v) },
      );
      return { dir, signIn, views };
    };
    // The app's environment for the home: the account lands in it.
    const home = folder();
    const added = start({ ...(homeEnvironment('antigravity', home) ?? {}) });
    await until(() => added.views.find((entry) => entry.url !== null));
    writeFileSync(join(added.dir, 'approve-home'), '');
    expect((await added.signIn.ended).code).toBe(0);
    expect(existsSync(join(home, 'account.json'))).toBe(true);
    expect(existsSync(join(added.dir, 'account.json'))).toBe(false);
    // The folder alone: where the person's own sign-in is (the stand-in's own folder).
    const other = folder();
    const alone = start({ ANTIGRAVITY_GEMINI_DIR: other });
    await until(() => alone.views.find((entry) => entry.url !== null));
    writeFileSync(join(alone.dir, 'approve'), '');
    expect((await alone.signIn.ended).code).toBe(0);
    expect(existsSync(join(other, 'account.json'))).toBe(false);
    expect(existsSync(join(alone.dir, 'account.json'))).toBe(true);
  }, 20_000);

  it('ends at once as not started when the program is missing', async () => {
    const missing = startSignIn(
      { file: join(folder(), 'missing.exe'), args: [] },
      { env: {}, limitMs: 1_000, onView: () => undefined },
    );
    expect((await missing.ended).how).toBe('notStarted');
  });
});
