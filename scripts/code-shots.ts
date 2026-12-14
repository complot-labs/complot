/**
 * Screenshots of the Code section for review, taken from the real built app
 * with the scripted tool: the empty app, the new thread, a request waiting, a
 * turn running, the sidebar with several projects and states, the narrow
 * window with the sidebar as a sheet, and the smaller surfaces (queue, the
 * changes of a turn, menus, search, the palette). One app launch per theme,
 * against a throwaway data folder and throwaway repositories; git runs with a
 * config file of its own.
 *
 *   node scripts/code-shots.ts --out <folder> [--themes dark,light] [--language en|es]
 *                              [--core] [--no-build]
 *
 * `--core` keeps to the pictures of the main states.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildApp, launchApp, removeDir, tempDataDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    themes: { type: 'string', default: 'dark,light' },
    language: { type: 'string', default: 'en' },
    core: { type: 'boolean', default: false },
    'no-build': { type: 'boolean', default: false },
  },
});

if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const OUT = resolve(values.out);
const LANGUAGE = values.language;
// The smaller surfaces are found by their English names.
const CORE = values.core || LANGUAGE !== 'en';
const ADD = LANGUAGE === 'es' ? 'Agregar proyecto' : 'Add project';
// The demo tool's choice follows the language too.
const ALLOW = LANGUAGE === 'es' ? 'Permitir' : 'Allow';
mkdirSync(OUT, { recursive: true });
if (!values['no-build']) buildApp();

const log = (text: string): void => void process.stdout.write(`${text}\n`);

async function run(theme: string): Promise<boolean> {
  const box = mkdtempSync(join(tmpdir(), 'complot-code-'));
  const config = join(box, 'gitconfig');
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
  const gitEnv = { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
  const git = (cwd: string, ...args: string[]): string =>
    execFileSync('git', args, {
      cwd,
      env: { ...process.env, ...gitEnv },
      encoding: 'utf8',
      windowsHide: true,
    });
  const repo = (name: string): string => {
    const root = join(box, name);
    mkdirSync(join(root, 'src'), { recursive: true });
    git(root, 'init', '--quiet', '--initial-branch=main');
    writeFileSync(join(root, 'README.md'), `# ${name}\n`);
    writeFileSync(join(root, 'src', 'app.ts'), 'export const answer = 42;\n');
    git(root, 'add', '--all');
    git(root, 'commit', '--quiet', '-m', 'Initial commit');
    return root;
  };
  const worktreeOf = (root: string, branch: string): string => {
    const blocks = git(root, 'worktree', 'list', '--porcelain').split(/\r?\n\r?\n/);
    const block = blocks.find((entry) => entry.includes(`branch refs/heads/${branch}`));
    const path = /^worktree (.+)$/m.exec(block ?? '')?.[1]?.trim();
    if (path === undefined) throw new Error(`no worktree on ${branch}`);
    return path;
  };
  const snapshots = (root: string): number =>
    git(root, 'for-each-ref', '--format=%(refname)', 'refs/complot/snapshots')
      .split('\n')
      .filter((line) => line.trim() !== '').length;

  const dataDir = tempDataDir();
  const { app, page } = await launchApp({
    dataDir,
    settings: { 'appearance.theme': theme, 'general.language': LANGUAGE },
    env: gitEnv,
  });
  let clean = true;
  page.on('pageerror', (error) => {
    clean = false;
    log(`PAGE ERROR: ${error.message}`);
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      clean = false;
      log(`console.error: ${message.text().slice(0, 300)}`);
    }
  });
  const suffix = LANGUAGE === 'en' ? theme : `${theme}-${LANGUAGE}`;
  const shot = async (name: string): Promise<void> => {
    // Menus, dialogs and the sheet slide in: the picture is of where they come to rest.
    await page.waitForTimeout(450);
    await page.screenshot({ path: join(OUT, `${name}-${suffix}.png`) });
    log(`shot ${name}-${suffix}`);
  };
  const size = (width: number, height: number) =>
    app.evaluate(
      ({ BrowserWindow }, s) => {
        const win = BrowserWindow.getAllWindows()[0];
        win?.unmaximize();
        win?.setMinimumSize(320, 400);
        win?.setSize(s.width, s.height);
        win?.center();
      },
      { width, height },
    );
  const editor = page.locator('.code-main [role="textbox"]');
  const send = async (text: string, key = 'Enter'): Promise<void> => {
    await editor.click();
    await page.keyboard.type(text);
    await page.keyboard.press(key);
  };
  const addProject = async (path: string, name: string): Promise<void> => {
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [folder],
      })) as typeof dialog.showOpenDialog;
    }, path);
    await page.locator('.code-side').getByRole('button', { name: ADD }).first().click();
    await page.locator('[data-project]', { hasText: name }).waitFor();
  };
  const row = (title: string | RegExp) =>
    page.locator('[data-project] [data-thread]', { hasText: title });
  /** Waits until this many turns on screen have ended. */
  const ended = (count: number) =>
    page.waitForFunction(
      (wanted) => document.querySelectorAll('.th-footer').length >= wanted,
      count,
      { timeout: 60_000 },
    );

  try {
    await size(1280, 800);
    await page.locator('.code-side').waitFor();
    // The backdrop of the empty thread comes in after the window is shown.
    await page.waitForTimeout(2500);
    await shot('01-empty-app');

    const web = repo('storefront');
    await addProject(web, 'storefront');
    await shot('02-new-thread');

    // A thread in its own worktree stops at an approval; files change while it waits.
    await send('Please approve the status check');
    await page.locator('.th-request').first().waitFor({ timeout: 30_000 });
    const tree = worktreeOf(web, 'demo-please-approve-the-status-check');
    // What is written after the snapshot that opens the turn is the turn's.
    while (snapshots(web) < 1) await page.waitForTimeout(100);
    writeFileSync(
      join(tree, 'src', 'status.ts'),
      'export const status = "ok";\nexport const checks = 3;\n',
    );
    writeFileSync(
      join(tree, 'README.md'),
      '# storefront\n\nRun the status check before a release.\n',
    );
    // The header and the thread's rows in the sidebar count the lines once the repository is
    // read again: a picture before that differs by its moment, not by the build.
    await page
      .waitForFunction(() => document.querySelectorAll('.ship-plus').length >= 3, null, {
        timeout: 15_000,
      })
      .catch(() => undefined);
    await page.mouse.move(700, 420);
    await shot('03-waiting-request');

    if (!CORE) {
      await send('Then tell me what changed');
      await page.getByText('1 queued').waitFor({ timeout: 10_000 });
      await page.getByText('1 queued').click();
      await shot('20-queued');
    }
    await page.getByRole('button', { name: ALLOW, exact: true }).click();
    await ended(CORE ? 1 : 2);
    if (!CORE) {
      await page.locator('.th-footer button', { hasText: /file/ }).first().waitFor();
      await shot('21-answered-with-changes');
      await page.locator('.th-footer button', { hasText: /file/ }).first().click();
      await page.getByRole('dialog').getByText('status.ts').waitFor({ timeout: 15_000 });
      await shot('22-turn-changes');
      await page.keyboard.press('Escape');
    }

    // Two threads started in the background: they end unread.
    await page.keyboard.press('Control+n');
    await send('Explain the retry policy', 'Control+Enter');
    await row(/retry policy/).waitFor();
    await send('Write the invoice export', 'Control+Enter');
    await row(/invoice export/).waitFor();

    // A second repository: one thread asks a question, one fails.
    const api = repo('billing-api');
    await addProject(api, 'billing-api');
    await send('I have a question about the database', 'Control+Enter');
    await row(/question about the database/).waitFor();
    await send('This one will fail', 'Control+Enter');
    await row(/will fail/).waitFor();

    // A plain folder is a project too.
    const notes = join(box, 'field-notes');
    mkdirSync(notes, { recursive: true });
    writeFileSync(join(notes, 'notes.txt'), 'Plain files, no repository.\n');
    await addProject(notes, 'field-notes');
    await send('Summarize these notes');
    await ended(1);
    await page.waitForTimeout(800);

    // And one that works right now.
    await row(/approve the status check/).click();
    await page.locator('.code-title').waitFor();
    const before = await page.locator('.th-footer').count();
    await send('Give me the slow answer');
    await page.getByText('Line 6 of a long answer').waitFor({ timeout: 30_000 });
    await page.mouse.move(700, 420);
    await shot('04-running-thread');
    await ended(before + 1);

    await send('Give me the slow answer once more');
    await page.getByText('Line 3 of a long answer').nth(1).waitFor({ timeout: 30_000 });
    await shot('05-sidebar-projects-and-states');

    await size(480, 800);
    await page.waitForTimeout(600);
    await shot('06-narrow-480');
    await page.keyboard.press('Control+b');
    await page.waitForTimeout(600);
    await shot('07-narrow-480-sidebar-sheet');
    await page.keyboard.press('Control+b');
    await size(1280, 800);
    await page.waitForTimeout(400);
    await ended(before + 2);

    if (!CORE) {
      await row(/question about the database/).click();
      await page.locator('.th-request').first().waitFor({ timeout: 30_000 });
      await shot('23-waiting-question');

      await row(/will fail/).click();
      await page.locator('.th-footer').first().waitFor({ timeout: 30_000 });
      await shot('24-failed-turn');

      await row(/retry policy/).click({ button: 'right' });
      await page.getByRole('menu').waitFor();
      await shot('25-thread-menu');
      await page.getByRole('menuitem', { name: 'Delete' }).click();
      await page.getByRole('alertdialog').waitFor();
      await shot('26-delete-confirm');
      await page.keyboard.press('Escape');

      await page.keyboard.press('Control+Shift+f');
      await page.keyboard.type('re');
      await shot('27-search');
      await page.keyboard.press('Escape');

      await page.keyboard.press('Control+k');
      await page.getByRole('dialog').waitFor();
      await shot('28-palette');
      await page.keyboard.type('demo');
      await shot('29-palette-thread-controls');
      await page.keyboard.press('Escape');

      // A page this section does not own: the kit's paddings and borders are intact.
      await page.keyboard.press('Control+,');
      await page.getByRole('dialog').waitFor({ timeout: 10_000 });
      await shot('30-settings');
      await page.keyboard.press('Escape');
    }
  } catch (error) {
    clean = false;
    log(`FAILED: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    await page.screenshot({ path: join(OUT, `failed-${suffix}.png`) }).catch(() => undefined);
  } finally {
    // Quitting asks first while a turn works: the script says yes.
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = (async () => ({
        response: 0,
        checkboxChecked: false,
      })) as typeof dialog.showMessageBox;
    });
    const closed = app.close().then(() => true);
    const late = new Promise<boolean>((done) => setTimeout(() => done(false), 15_000));
    if (!(await Promise.race([closed, late]))) {
      log('the app did not close in time: ending the process this script started');
      app.process().kill();
    }
    removeDir(dataDir);
    removeDir(box);
  }
  return clean;
}

let ok = true;
for (const theme of values.themes.split(',')) ok = (await run(theme.trim())) && ok;
process.exit(ok ? 0 : 1);
