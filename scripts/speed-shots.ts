/**
 * Pictures of the waits that adding a project and a thread's first worktree
 * still show, from the real built app with the scripted tool: the folder
 * still being read under a project just added, the line while the worktree
 * is made and while the setup script runs, a worktree that could not be
 * made, the bar under the composer once the folder is read, and a send whose
 * worktree was ready. Every picture in dark and light, English and Spanish, at 1280×800 and
 * 720×600, with an `index.txt`. Throwaway data folder and repositories under
 * `.tmp/`; git runs with a config file of its own. Takes the heavy-work lock.
 *
 *   node scripts/speed-shots.ts --out <folder> [--no-build] [--only dark-es,light-en]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Locator } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    /** Only these themes and languages (`dark-es`); the index keeps the other pictures' lines. */
    only: { type: 'string' },
    /** Only these pictures: `01` (with `02`, its sequel), `03`, `04`, `05` (with `06`). */
    scenes: { type: 'string', default: '01,03,04,05' },
  },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const OUT = resolve(values.out);
const SCENES = new Set(values.scenes.split(',').map((scene) => scene.trim()));
const log = (text: string): void => void process.stdout.write(`${text}\n`);

const LOCK = 'D:/Complot/research/tmp/heavy.lock';
const lockText = (): string => {
  try {
    return readFileSync(LOCK, 'utf8');
  } catch {
    return '';
  }
};
// Already held by this lane (a batch run under one lock): left to its holder.
const held = lockText().startsWith('scope-speed');
if (!held && existsSync(LOCK) && Date.now() - statSync(LOCK).mtimeMs < 30 * 60_000) {
  log(`The heavy-work lock is taken: ${lockText().trim()}`);
  process.exit(3);
}
if (!held) {
  mkdirSync('D:/Complot/research/tmp', { recursive: true });
  writeFileSync(LOCK, `scope-speed, speed-shots, ${new Date().toISOString()}\n`);
  process.on('exit', () => {
    if (lockText().startsWith('scope-speed')) rmSync(LOCK, { force: true });
  });
}

mkdirSync(OUT, { recursive: true });
if (!values['no-build']) buildApp();

const SIZES = [
  { width: 1280, height: 800 },
  { width: 720, height: 600 },
] as const;
const index: string[] = [];

const WORDS = {
  en: {
    add: 'Add project',
    newThread: 'New thread',
    sidebar: 'Toggle sidebar',
    newIn: (name: string) => `New thread in ${name}`,
    worktree: 'Workspace: New worktree',
    creating: /Creating worktree|Fetching the base branch/,
    setup: 'Running the setup script…',
    failed: 'The worktree could not be created',
    startNow: 'Start now',
    useFolder: 'Use the project folder',
    quit: 'Quit',
  },
  es: {
    add: 'Agregar proyecto',
    newThread: 'Nuevo hilo',
    sidebar: 'Alternar barra lateral',
    newIn: (name: string) => `Nuevo hilo en ${name}`,
    worktree: 'Espacio de trabajo: Nuevo worktree',
    creating: /Creando worktree|Trayendo la rama base/,
    setup: 'Ejecutando el script de preparación…',
    failed: 'No se pudo crear el worktree',
    startNow: 'Empezar ya',
    useFolder: 'Usar la carpeta del proyecto',
    quit: 'Salir',
  },
} as const;

async function run(theme: string, language: 'en' | 'es'): Promise<boolean> {
  const words = WORDS[language];
  const box = join(ROOT, '.tmp', `shots-${theme}-${language}`);
  rmSync(box, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  mkdirSync(box, { recursive: true });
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
  const repo = (name: string, files = 40): string => {
    const root = join(box, name);
    mkdirSync(join(root, 'src'), { recursive: true });
    git(root, 'init', '--quiet', '--initial-branch=main');
    writeFileSync(join(root, 'README.md'), `# ${name}\n`);
    for (let n = 0; n < files; n++) {
      writeFileSync(join(root, 'src', `part-${n}.ts`), `export const part${n} = ${n};\n`);
    }
    git(root, 'add', '--all');
    git(root, 'commit', '--quiet', '-m', 'Initial commit');
    return root;
  };

  const dataDir = join(box, 'data');
  mkdirSync(dataDir, { recursive: true });
  const { app, page } = await launchApp({
    dataDir,
    settings: { 'appearance.theme': theme, 'general.language': language },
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
  const prep = page.locator('.code-main .code-prep');
  const note = page.locator('.composer-context-note');
  const nextFolder = (path: string) =>
    app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [folder],
      })) as typeof dialog.showOpenDialog;
    }, path);
  const addButton = async (): Promise<Locator> => {
    const button = page.locator('.code-side').getByRole('button', { name: words.add }).first();
    if (!(await button.isVisible())) {
      // A narrow window keeps the sidebar as a sheet.
      await page.getByRole('button', { name: words.sidebar }).first().click();
      await button.waitFor();
    }
    return button;
  };
  /** A picture of a passing state: taken again until the state is still there after it. */
  const shotWhile = async (
    name: string,
    caption: string,
    still: () => Promise<boolean>,
    again: () => Promise<void>,
  ): Promise<boolean> => {
    for (let attempt = 1; attempt <= 6; attempt++) {
      const file = `${name}.png`;
      await page.screenshot({ path: join(OUT, file) });
      if (await still()) {
        index.push(`${file}  ${caption}`);
        log(`shot ${file} (attempt ${attempt})`);
        return true;
      }
      log(`missed ${file} on attempt ${attempt}`);
      await again();
    }
    return false;
  };
  /** A send settles first: its message rises (200 ms) and the empty screen fades (300 ms). */
  const settled = (): Promise<void> => page.waitForTimeout(700);
  /** When the host last wrote this line, or 0. */
  const hostLine = (msg: string): number => {
    const file = join(dataDir, 'logs', 'host.log');
    if (!existsSync(file)) return 0;
    let at = 0;
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (!line.startsWith('{')) continue;
      const entry = JSON.parse(line) as { time: string; msg: string };
      if (entry.msg === msg) at = Math.max(at, Date.parse(entry.time));
    }
    return at;
  };
  const shot = async (name: string, caption: string): Promise<void> => {
    // What slides in comes to rest first.
    await page.waitForTimeout(450);
    const file = `${name}.png`;
    await page.screenshot({ path: join(OUT, file) });
    index.push(`${file}  ${caption}`);
    log(`shot ${file}`);
  };

  let ok = true;
  let made = 0;
  try {
    await size(1280, 800);
    await page.locator('.code-side').waitFor();
    await page.waitForTimeout(1500);

    // A project whose worktrees run a setup script that takes a while.
    const lantern = repo('lantern');
    await nextFolder(lantern);
    await (await addButton()).click();
    await page.getByRole('button', { name: words.worktree }).waitFor();
    await page.keyboard.press('Control+,');
    const dialog = page.locator('[role="dialog"]').first();
    await dialog.waitFor();
    await dialog.locator('.settings-nav-item[data-page="git"]').click();
    const script = dialog.locator('[id="settings-row-git-setup-script"] textarea');
    await script.fill('echo Installing dependencies & ping -n 8 127.0.0.1 > NUL');
    await script.blur();
    if (!(await dialog.textContent())?.includes('lantern')) log('the Git page is not of lantern');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });

    for (const { width, height } of SIZES) {
      await size(width, height);
      await page.waitForTimeout(600);
      const inner = await page.evaluate(() => `${window.innerWidth}×${window.innerHeight}`);
      const suffix = `${theme}-${language}-${width}x${height}`;
      log(`${suffix}: the page is ${inner}`);

      // 1. A project just added: its row and the composer are there, the folder is still being read.
      if (SCENES.has('01')) {
        const addOne = async (): Promise<void> => {
          made += 1;
          await nextFolder(repo(`orbit-${width}-${made}`, 600));
          await (await addButton()).click();
          await note.waitFor({ timeout: 10_000 }).catch(() => undefined);
        };
        // The draft stays when the project changes: written first, so the picture is taken
        // the moment the project is added, while its folder is still being read.
        const draft = async (): Promise<void> => {
          // On a new thread's screen: the draft is that screen's.
          await page
            .locator('.code-side')
            .getByRole('button', { name: words.newThread, exact: true })
            .click();
          await editor.click();
          await page.keyboard.press('Control+a');
          await page.keyboard.insertText('Add a retry to the upload');
        };
        await draft();
        await addOne();
        ok =
          (await shotWhile(
            `01-add-reading-${suffix}`,
            `Project just added (${theme}, ${language}, ${width}×${height}): row, composer and text at once; the strip under the composer says the folder is still being read (review: ${width >= 1000 ? 'fine' : 'MINOR, a red dot on the 720 pictures of 01 to 03; none now, the failed thread went on in the project folder'}).`,
            async () => (await note.count()) > 0,
            async () => {
              await draft();
              await addOne();
            },
          )) && ok;

        // 2. Sent before its worktree was ready: the line says what is being made.
        await page.getByRole('button', { name: words.worktree }).waitFor();
        await page.keyboard.press('Enter');
        await prep.filter({ hasText: words.creating }).waitFor({ timeout: 20_000 });
        await settled();
        ok =
          (await shotWhile(
            `02-worktree-creating-${suffix}`,
            `Sent at once after adding the project (${theme}, ${language}, ${width}×${height}), taken once the send has settled (review: REAL, 02 taken mid-fade): the message at full ink, the line says the worktree is being created, with no Stop of its own (review: REAL, Stop twice), its glyph and words in the pill's columns.`,
            async () => (await prep.filter({ hasText: words.creating }).count()) > 0,
            async () => undefined,
          )) && ok;
        await page.locator('.code-main .th-footer').first().waitFor({ timeout: 60_000 });
      }

      // 3. The project's setup script runs in the new worktree: the line says so, with its output.
      if (SCENES.has('03')) {
        const block = page.locator('[data-project]', { hasText: 'lantern' });
        await block.hover();
        await block.getByRole('button', { name: words.newIn('lantern') }).click();
        await page.getByRole('button', { name: words.worktree }).waitFor();
        await editor.click();
        await page.keyboard.type('Explain the retry policy');
        await page.keyboard.press('Enter');
        await prep.filter({ hasText: words.setup }).waitFor({ timeout: 30_000 });
        const output = prep.locator('.code-prep-action[aria-expanded]');
        await output.waitFor({ timeout: 10_000 }).catch(() => undefined);
        if ((await output.count()) > 0) await output.click();
        await shot(
          `03-worktree-setup-${suffix}`,
          `New worktree with a setup script (${theme}, ${language}, ${width}×${height}): the whole line says the script is running (review: REAL, Spanish line cut at 720), Output shown pressed with its output open (review: MINOR, Output state), Start now, no Stop of its own (review: REAL, Stop twice), in the pill's columns (review: MINOR, columns).`,
        );
        // Start now: the thread goes on without waiting for the script (unless it is over already).
        const startNow = prep.getByRole('button', { name: words.startNow });
        if ((await startNow.count()) > 0)
          await startNow.click({ timeout: 5000 }).catch(() => undefined);
        await page.locator('.code-main .th-footer').first().waitFor({ timeout: 60_000 });
      }

      // 4. A worktree that cannot be made: the thread stays, with what can be done.
      if (SCENES.has('04')) {
        const broken = `broken-${width}`;
        const brokenRoot = repo(broken);
        mkdirSync(join(dataDir, 'worktrees'), { recursive: true });
        writeFileSync(join(dataDir, 'worktrees', broken), 'not a folder');
        await nextFolder(brokenRoot);
        await (await addButton()).click();
        await page.getByRole('button', { name: words.worktree }).waitFor();
        await editor.click();
        await page.keyboard.type('Fix the flaky test');
        await page.keyboard.press('Enter');
        await page
          .locator('.code-main .code-prep[data-tone="bad"]', { hasText: words.failed })
          .waitFor({ timeout: 60_000 });
        await shot(
          `04-spare-failed-${suffix}`,
          `A worktree that could not be made (${theme}, ${language}, ${width}×${height}): ${width >= 1000 ? 'one line in words' : 'one line in words, its actions on a second row at this width'}, no git text or path (review: REAL, raw git text; REAL, English in Spanish), its glyph red as the thread's dot in the sidebar (review: MINOR, two colours), Try again and Use the project folder (review: MINOR, five words).`,
        );
        // The thread goes on in the project folder: no failure is left for the next pictures.
        await page.locator('.code-main').getByRole('button', { name: words.useFolder }).click();
        await page.locator('.code-main .th-footer').first().waitFor({ timeout: 60_000 });
      }

      // 5. A project added and read: the bar under the composer says what the send will use.
      if (SCENES.has('05')) {
        const ready = repo(`ready-${width}`);
        const added = Date.now();
        await nextFolder(ready);
        await (await addButton()).click();
        await page.getByRole('button', { name: words.worktree }).waitFor();
        await page
          .locator('.code-main [data-control="branch"]', { hasText: 'main' })
          .waitFor({ timeout: 30_000 });
        await note.waitFor({ state: 'hidden', timeout: 30_000 });
        // Its worktree is made ahead meanwhile: the send below finds it ready.
        const deadline = Date.now() + 60_000;
        while (hostLine('spare worktree ready') < added && Date.now() < deadline) {
          await page.waitForTimeout(200);
        }
        await shot(
          `05-folder-read-${suffix}`,
          `A project added and read (${theme}, ${language}, ${width}×${height}): the bar under the composer names the project, New worktree and the base branch, no reading line (review: set, no picture of the bar once read).`,
        );

        // 6. Sent with the worktree ready: the turn starts at once, no line about a worktree.
        await editor.click();
        await page.keyboard.type('Explain the retry policy');
        await page.keyboard.press('Enter');
        await page.locator('.code-main .th-item[data-kind="user"]').first().waitFor();
        await settled();
        const lines = await prep.count();
        if (lines > 0) {
          ok = false;
          log(`06 ${suffix}: a preparation line is on screen with the worktree ready`);
        }
        await shot(
          `06-sent-ready-${suffix}`,
          `Sent with the worktree made ahead ready (${theme}, ${language}, ${width}×${height}): the thread runs in its worktree at once, ${width >= 1000 ? 'its branch in the header' : 'the header too narrow for its branch'}, no line about a worktree (review: set, no picture of a send with the spare ready).`,
        );
        await page.locator('.code-main .th-footer').first().waitFor({ timeout: 60_000 });
      }
    }
  } catch (error) {
    ok = false;
    log(
      `FAILED (${theme}, ${language}): ${error instanceof Error ? error.message : String(error)}`,
    );
    await page
      .screenshot({ path: join(OUT, `failed-${theme}-${language}.png`) })
      .catch(() => undefined);
  } finally {
    // A thread or a setup script still at work makes Quit ask first (the system's box
    // once the window is closed): answered Quit here. An app that still has not closed
    // is ended with everything it started, by its own process id.
    await app
      .evaluate(({ dialog }) => {
        dialog.showMessageBox = (async () => ({
          response: 0,
          checkboxChecked: false,
        })) as typeof dialog.showMessageBox;
      })
      .catch(() => undefined);
    const pid = app.process().pid;
    const closed = app.close().then(
      () => true,
      () => true,
    );
    void page
      .getByRole('button', { name: words.quit, exact: true })
      .click({ timeout: 15_000 })
      .catch(() => undefined);
    const late = new Promise<boolean>((done) => setTimeout(() => done(false), 30_000));
    if (!(await Promise.race([closed, late])) && pid !== undefined) {
      log(`(${theme}, ${language}) the app did not close: ended by its process id`);
      try {
        execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
      } catch {
        // Gone meanwhile.
      }
    }
    // A setup script the app started can outlive it a few seconds.
    try {
      removeDir(box, 90_000);
    } catch (error) {
      log(
        `(${theme}, ${language}) the data folder stays: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  if (!clean) log(`(${theme}, ${language}) the page reported errors`);
  return ok && clean;
}

const only = values.only?.split(',').map((entry) => entry.trim()) ?? null;
let ok = true;
for (const theme of ['dark', 'light']) {
  for (const language of ['en', 'es'] as const) {
    if (only !== null && !only.includes(`${theme}-${language}`)) continue;
    ok = (await run(theme, language)) && ok;
  }
}
// The lines of pictures taken now replace their earlier lines; the others stay.
const indexFile = join(OUT, 'index.txt');
const taken = new Set(index.map((line) => line.split(' ')[0]));
const kept = existsSync(indexFile)
  ? readFileSync(indexFile, 'utf8')
      .split(/\r?\n/)
      .filter((line) => line.trim() !== '' && !taken.has(line.split(' ')[0]))
  : [];
writeFileSync(indexFile, `${[...kept, ...index].sort().join('\n')}\n`);
log(ok ? 'all pictures taken' : 'some pictures are missing');
process.exit(ok ? 0 : 1);
