/**
 * The one tiny live check of the Code section: an installed coding tool in
 * the real app, in a throwaway repository, with two one-line prompts. The
 * thread works in a worktree of its own; the tool creates a file, then adds a
 * line to it; the script reads what each turn says it changed, opens the
 * changes of the second turn and undoes them, and checks the folder.
 *
 * Spends a little of the tool's own quota: run it by hand, never from a test.
 *
 *   node scripts/code-live.ts --provider claude|codex            lists the tool's models and levels
 *   node scripts/code-live.ts --provider claude --model "<label>" [--level "<label>"] --send
 *                             [--shots <folder>] [--no-build]
 *
 * `--model` and `--level` are the tool's own words, exactly as its menu shows
 * them: pick the cheapest model and the lowest level it offers. Without
 * `--send` nothing is asked of the tool.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    provider: { type: 'string' },
    model: { type: 'string' },
    level: { type: 'string' },
    send: { type: 'boolean', default: false },
    shots: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
  },
});
const provider = values.provider;
if (provider !== 'claude' && provider !== 'codex') {
  process.stderr.write('Give --provider claude or --provider codex\n');
  process.exit(2);
}
if (values.send && values.model === undefined) {
  process.stderr.write('Give --model "<label>" with --send (list them first, without --send)\n');
  process.exit(2);
}

const PROMPTS = [
  'Create a file named hello.txt whose only content is the word hello, then reply with the single word done.',
  'Add a second line with the word world to hello.txt, then reply with the single word done.',
] as const;

if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const work = mkdtempSync(join(ROOT, '.tmp', 'code-live-'));
const shots = values.shots === undefined ? null : resolve(values.shots);
if (shots !== null) mkdirSync(shots, { recursive: true });
const log = (text: string): void => void process.stdout.write(`${text}\n`);

const config = join(work, 'gitconfig');
writeFileSync(
  config,
  [
    '[user]\n\tname = Test Person\n\temail = person@example.invalid',
    '[init]\n\tdefaultBranch = main',
    '[core]\n\tautocrlf = false\n\tfsmonitor = false',
    '[commit]\n\tgpgsign = false',
    '[gc]\n\tauto = 0',
    '',
  ].join('\n'),
);
// The app, and the tool it starts, run git with this file: the person's own git settings are not read or touched.
const gitEnv = { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    env: { ...process.env, ...gitEnv },
    encoding: 'utf8',
    windowsHide: true,
  });
const repo = join(work, 'live-check');
mkdirSync(repo, { recursive: true });
git(repo, 'init', '--quiet', '--initial-branch=main');
writeFileSync(join(repo, 'README.md'), '# live-check\n');
git(repo, 'add', '--all');
git(repo, 'commit', '--quiet', '-m', 'Initial commit');

const { app, page } = await launchApp({
  dataDir: join(work, 'data'),
  env: { COMPLOT_PROVIDERS: provider, COMPLOT_DEMO_DRIVER: '0', ...gitEnv },
});
page.on('pageerror', (error) => log(`PAGE ERROR: ${error.message}`));
const shot = async (name: string): Promise<void> => {
  if (shots === null) return;
  await page.waitForTimeout(450);
  await page.screenshot({ path: join(shots, `live-${provider}-${name}.png`) });
};

let failed = false;
const check = (what: string, ok: boolean): void => {
  log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed = true;
};

try {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setSize(1280, 800);
    win?.center();
  });
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [folder],
    })) as typeof dialog.showOpenDialog;
  }, repo);
  await page.locator('.code-side').getByRole('button', { name: 'Add project' }).first().click();
  await page.locator('[data-project]', { hasText: 'live-check' }).waitFor();

  // The tool's own models and levels, as its menu shows them.
  const model = page.locator('.code-main [data-control="model"]');
  await model.waitFor({ timeout: 60_000 });
  await model.click();
  const picker = page.locator('.composer-picker');
  await picker.locator('[role="option"]').first().waitFor({ timeout: 60_000 });
  const models = await picker.locator('[role="option"]').allTextContents();
  log(`models: ${models.map((text) => text.trim()).join(' | ')}`);
  const groups = picker.locator('[role="radiogroup"]');
  for (let index = 0; index < (await groups.count()); index++) {
    const group = groups.nth(index);
    const labels = await group.locator('[role="radio"]').allTextContents();
    log(
      `${(await group.getAttribute('aria-label')) ?? 'level'}: ${labels.map((text) => text.trim()).join(' | ')}`,
    );
  }
  if (!values.send) {
    await page.keyboard.press('Escape');
    log('Nothing was sent. Run again with --model, --level and --send.');
  } else {
    await picker.getByRole('option', { name: values.model ?? '', exact: true }).click();
    // Levels belong to the model: they are read again once it is chosen.
    if ((await picker.count()) === 0) await model.click();
    if (values.level !== undefined) {
      await picker.getByRole('radio', { name: values.level, exact: true }).click();
    }
    await page.keyboard.press('Escape');
    log(`chosen: ${(await model.getAttribute('aria-label')) ?? ''}`);
    const access = page.locator('.code-main [data-control]:not([data-control="model"])');
    for (let index = 0; index < (await access.count()); index++) {
      const label = await access.nth(index).getAttribute('aria-label');
      if (label?.includes(':') === true) log(`left as it was: ${label}`);
    }
    await shot('01-before');

    const editor = page.locator('.code-main [role="textbox"]');
    const footers = page.locator('.th-footer');
    /** Sends one prompt and sees the turn through, allowing what the tool asks to do. */
    const turn = async (prompt: string): Promise<string> => {
      const before = await footers.count();
      await editor.click();
      await page.keyboard.type(prompt);
      await page.keyboard.press('Enter');
      const deadline = Date.now() + 240_000;
      while ((await footers.count()) <= before) {
        if (Date.now() > deadline) throw new Error('the turn did not end in 240 s');
        const ask = page.locator('.th-request-actions').last().locator('button:enabled').first();
        if ((await ask.count()) > 0 && (await ask.isVisible())) {
          log(`the tool asked; answered with its first choice: ${(await ask.textContent()) ?? ''}`);
          await ask.click();
        }
        await page.waitForTimeout(500);
      }
      // What the turn changed is measured right after it ends.
      await page.waitForTimeout(2500);
      return ((await footers.last().textContent()) ?? '').replace(/\s+/g, ' ').trim();
    };

    const first = await turn(PROMPTS[0]);
    log(`turn 1 ends with: ${first}`);
    const branch = (
      (await page.locator('[data-control="place-branch"]').textContent()) ?? ''
    ).trim();
    const blocks = git(repo, 'worktree', 'list', '--porcelain').split(/\r?\n\r?\n/);
    const block = blocks.find((entry) => entry.includes(`branch refs/heads/${branch}`));
    const tree = /^worktree (.+)$/m.exec(block ?? '')?.[1]?.trim() ?? '';
    log(`branch: ${branch}`);
    check('the thread works in a worktree of its own', tree !== '' && existsSync(tree));
    const file = join(tree, 'hello.txt');
    check('turn 1 made hello.txt', existsSync(file));
    check('turn 1 counts 1 file', /\b1 file\b/.test(first));
    check(
      'the project folder itself is untouched',
      !existsSync(join(repo, 'hello.txt')) && git(repo, 'status', '--porcelain').trim() === '',
    );
    await shot('02-turn-1');

    const second = await turn(PROMPTS[1]);
    log(`turn 2 ends with: ${second}`);
    const lines = (): string[] =>
      existsSync(file)
        ? readFileSync(file, 'utf8')
            .split(/\r?\n/)
            .filter((line) => line.trim() !== '')
        : [];
    check('turn 2 added a line', lines().length === 2);
    check('turn 2 counts 1 file', /\b1 file\b/.test(second));
    const row = page.locator('[data-project] [data-thread]').first();
    log(`the thread's row: ${((await row.textContent()) ?? '').replace(/\s+/g, ' ').trim()}`);
    await shot('03-turn-2');

    // The changes of the second turn, and undoing them alone.
    await footers.last().locator('button', { hasText: /file/ }).click();
    const changes = page.getByRole('dialog');
    await changes.getByText('hello.txt').waitFor({ timeout: 15_000 });
    await shot('04-turn-2-changes');
    await changes.getByRole('button', { name: 'Undo changes' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Undo changes' }).click();
    await page.getByText('1 file put back.').waitFor({ timeout: 15_000 });
    check('undoing turn 2 leaves the file as turn 1 made it', lines().length === 1);
    check('the file of turn 1 is still there', existsSync(file));
    await shot('05-after-undo');
  }
} catch (error) {
  failed = true;
  log(`FAILED: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  if (shots !== null) {
    await page
      .screenshot({ path: join(shots, `live-${provider}-failed.png`) })
      .catch(() => undefined);
  }
} finally {
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = (async () => ({
      response: 0,
      checkboxChecked: false,
    })) as typeof dialog.showMessageBox;
  });
  const closed = app.close().then(() => true);
  const late = new Promise<boolean>((done) => setTimeout(() => done(false), 20_000));
  if (!(await Promise.race([closed, late]))) app.process().kill();
  removeDir(work);
}
process.exit(failed ? 1 : 0);
