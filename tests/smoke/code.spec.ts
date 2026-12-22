import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { launchApp, removeDir, tempDataDir } from '../../scripts/lib/app.ts';

/** A new thread's question: it names the chosen project, or asks where to start without one. */
const NEW_THREAD = /^(What are we building in .+|Where do we start)\?$/;

/**
 * The Code section in the real built app, with the scripted tool: a project
 * is added, a thread works in a worktree of its own, a request is answered, a
 * message is queued, a turn is stopped, and everything is there again after a
 * restart. Then the sidebar: rename, search, pick several, archive, delete.
 *
 * Repositories and the data folder are throwaway; git runs with a config file
 * of its own, here and inside the app.
 */

interface GitBox {
  readonly dir: string;
  readonly env: Record<string, string>;
  git(cwd: string, ...args: string[]): string;
  repo(name: string): string;
  folder(name: string): string;
}

function gitBox(): GitBox {
  const dir = mkdtempSync(join(tmpdir(), 'complot-code-'));
  const config = join(dir, 'gitconfig');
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
  const env = {
    GIT_CONFIG_GLOBAL: config,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
  };
  const git = (cwd: string, ...args: string[]): string =>
    execFileSync('git', args, {
      cwd,
      env: { ...process.env, ...env },
      encoding: 'utf8',
      windowsHide: true,
    });
  return {
    dir,
    env,
    git,
    repo(name) {
      const root = join(dir, name);
      mkdirSync(join(root, 'src'), { recursive: true });
      git(root, 'init', '--quiet', '--initial-branch=main');
      writeFileSync(join(root, 'README.md'), `# ${name}\n`);
      writeFileSync(join(root, 'src', 'app.ts'), 'export const answer = 42;\n');
      git(root, 'add', '--all');
      git(root, 'commit', '--quiet', '-m', 'Initial commit');
      return root;
    },
    folder(name) {
      const root = join(dir, name);
      mkdirSync(root, { recursive: true });
      writeFileSync(join(root, 'notes.txt'), 'Plain files, no repository.\n');
      return root;
    },
  };
}

/** The folder dialog answers with this folder: the real button, bridge and main path run. */
async function nextFolder(app: ElectronApplication, folder: string): Promise<void> {
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [path],
    })) as typeof dialog.showOpenDialog;
  }, folder);
}

/** The folder of the worktree that is on a branch. */
function worktreeOf(box: GitBox, repo: string, branch: string): string {
  const blocks = box.git(repo, 'worktree', 'list', '--porcelain').split(/\r?\n\r?\n/);
  const block = blocks.find((entry) => entry.includes(`branch refs/heads/${branch}`));
  const path = /^worktree (.+)$/m.exec(block ?? '')?.[1]?.trim();
  if (path === undefined) throw new Error(`no worktree on ${branch}`);
  return path;
}

const sidebar = (page: Page): Locator => page.getByRole('navigation', { name: 'Threads' });
const editor = (page: Page): Locator => page.locator('.code-main [role="textbox"]');
const projectBlock = (page: Page, name: string): Locator =>
  page.locator('[data-project]', { hasText: name });
const threadRow = (page: Page, title: string | RegExp): Locator =>
  page.locator('[data-project] [data-thread]', { hasText: title });

async function addProject(app: ElectronApplication, page: Page, folder: string): Promise<void> {
  await nextFolder(app, folder);
  await sidebar(page).getByRole('button', { name: 'Add project' }).click();
}

async function send(page: Page, text: string, key = 'Enter'): Promise<void> {
  await editor(page).click();
  await page.keyboard.type(text);
  await page.keyboard.press(key);
}

test('a thread in its own worktree: approval, queue, stop, and everything back after a restart', async () => {
  const dataDir = tempDataDir();
  const box = gitBox();
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({ dataDir, env: box.env }));

    // With no project the sidebar says what to do, and the empty thread is ready to type in.
    await expect(sidebar(page).getByText('No projects yet')).toBeVisible();
    await expect(page.getByRole('heading', { name: NEW_THREAD })).toBeVisible();

    // A project is a folder: one press, one dialog.
    const repo = box.repo('storefront');
    await addProject(app, page, repo);
    await expect(projectBlock(page, 'storefront')).toBeVisible();
    // In a repository a new thread gets a worktree of its own unless the person says otherwise.
    await expect(page.getByRole('button', { name: 'Project: storefront' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Workspace: New worktree' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Base branch: main' })).toBeVisible();

    // One sentence starts the work. The thread is there at once; the tool asks before it runs a command.
    await send(page, 'Please approve the status check');
    const allow = page.getByRole('button', { name: 'Allow', exact: true });
    await expect(allow).toBeVisible({ timeout: 30_000 });
    const branch = 'demo-please-approve-the-status-check';
    await expect(page.locator('[data-control="place-branch"]')).toContainText(branch);
    // The worktree is real: a folder under the data folder, on a branch of the repository (its
    // name is under the box a moment before git has it: the tool does not wait for that).
    await expect
      .poll(() => box.git(repo, 'worktree', 'list', '--porcelain'), { timeout: 15_000 })
      .toContain(`refs/heads/${branch}`);
    expect(existsSync(join(dataDir, 'worktrees'))).toBe(true);
    expect(box.git(repo, 'status', '--porcelain').trim()).toBe('');
    // While the turn waits a file appears in the worktree, as a tool would write it.
    const tree = worktreeOf(box, repo, branch);
    await expect.poll(() => snapshotCount(box, repo), { timeout: 15_000 }).toBe(1);
    writeFileSync(join(tree, 'notes.md'), 'written during the turn\n');
    // A thread that waits for the person says so on its own row, in its project; the title bar repeats nothing.
    const needs = sidebar(page).locator('[data-thread][data-attention="needs"]');
    await expect(needs).toHaveCount(1);
    await expect(threadRow(page, /status check/i)).toHaveCount(1);
    await expect(page.locator('.shell-crumbs')).toHaveText('');

    // A message sent while the turn waits is queued, not lost and not sent over the request.
    await send(page, 'Then tell me what changed');
    await expect(page.getByText('1 queued')).toBeVisible();

    // The answer to the request lets the turn end; the queued message goes out by itself
    // and its answer streams in.
    await allow.click();
    await expect(page.getByText('The command ran.')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('That is all.')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('1 queued')).toHaveCount(0);
    await expect(needs).toHaveCount(0);

    // The turn says what it changed on disk, measured between its two snapshots; the header counts
    // what the worktree holds uncommitted, and the thread's row wears the mark of it.
    const uncommitted = page.locator('.code-head [data-ship="chip"]');
    const mark = threadRow(page, /approve the status check/).locator('.code-mark');
    const changed = page.locator('.th-footer button', { hasText: '1 file' });
    await expect(changed).toBeVisible({ timeout: 15_000 });
    await expect(uncommitted).toHaveText('+1', { timeout: 15_000 });
    await expect(mark).toHaveCount(1);
    await changed.click();
    // The side panel has a Changes tab: the turn's changes open there, not in the section's own dialog.
    const changes = page.locator('[data-ship="changes"][data-scope="turn"]');
    await expect(changes).toContainText('notes.md', { timeout: 20_000 });
    // Undoing the turn puts the folder back as it was before it.
    await changes.getByRole('button', { name: 'Undo this turn' }).click();
    const undo = page.getByRole('alertdialog');
    // Git reads the folder first, to say how many files would go.
    await expect(undo).toContainText('Undo the changes of this turn?', { timeout: 15_000 });
    await expect(undo).toContainText('1 file the turn created goes to the recycle bin');
    await undo.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByText('1 file removed')).toBeVisible({ timeout: 15_000 });
    expect(existsSync(join(tree, 'notes.md'))).toBe(false);
    // The panel goes back to closed, as the rest of this thread's story has it.
    await page.locator('.code-head').getByRole('button', { name: 'Toggle side panel' }).click();
    await expect(changes).toHaveCount(0);
    await expect(uncommitted).toHaveCount(0);
    await expect(mark).toHaveCount(0);

    // A long answer is seen while it streams, and stops when the person says so.
    await send(page, 'Give me the slow answer');
    await expect(page.getByText(/Line 2 of a long answer/)).toBeVisible({ timeout: 30_000 });
    // Its own row says it works, where it has always been in the list.
    const working = sidebar(page).locator('[data-thread][data-attention="working"]');
    await expect(working).toHaveCount(1);
    await page.keyboard.press('Control+.');
    await expect(page.getByText('Stopped', { exact: true }).first()).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText(/Line 40 of a long answer/)).toHaveCount(0);
    await expect(working).toHaveCount(0);

    // The title is renamed where it stands, and the sidebar follows.
    await page.locator('.code-title').dblclick();
    await page.locator('.code-title-edit').fill('Status check');
    await page.keyboard.press('Enter');
    await expect(threadRow(page, 'Status check')).toBeVisible();

    // A half-written message stays with its thread.
    await editor(page).click();
    await page.keyboard.type('half a thought');
    await page.keyboard.press('Control+n');
    await expect(page.getByRole('heading', { name: NEW_THREAD })).toBeVisible();
    await expect(editor(page)).toHaveText('');
    await threadRow(page, 'Status check').click();
    await expect(editor(page)).toContainText('half a thought');

    // ── After a restart everything is as it was ──────────────────────────
    await app.close();
    ({ app, page } = await launchApp({ dataDir, env: box.env }));
    await expect(projectBlock(page, 'storefront')).toBeVisible();
    await expect(threadRow(page, 'Status check')).toBeVisible();
    // The thread that was open is open again, in its worktree, with its conversation and its draft.
    await expect(page.locator('.code-title')).toHaveText('Status check');
    await expect(page.locator('[data-control="place-branch"]')).toContainText(branch);
    await expect(page.getByText('Please approve the status check')).toBeVisible();
    await expect(page.getByText('That is all.')).toBeVisible();
    await expect(page.getByText('Stopped', { exact: true }).first()).toBeVisible();
    await expect(editor(page)).toContainText('half a thought');
    await expect(sidebar(page).locator('[data-thread][data-attention]')).toHaveCount(0);
    expect(box.git(repo, 'worktree', 'list', '--porcelain')).toContain(`refs/heads/${branch}`);
  } finally {
    await app?.close();
    removeDir(dataDir);
    removeDir(box.dir);
  }
});

test('the sidebar: threads in the background, rename, search, several at once, archive, delete', async () => {
  const dataDir = tempDataDir();
  const box = gitBox();
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({ dataDir, env: box.env }));
    const repo = box.repo('billing');
    await addProject(app, page, repo);
    await expect(projectBlock(page, 'billing')).toBeVisible();

    // Ctrl+Enter starts a thread and stays here for the next one, with the same choices.
    await send(page, 'Explain the retry policy', 'Control+Enter');
    await expect(threadRow(page, /retry policy/)).toBeVisible();
    await expect(page.getByRole('heading', { name: NEW_THREAD })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Workspace: New worktree' })).toBeVisible();
    await expect(editor(page)).toHaveText('');
    await send(page, 'Write the invoice export', 'Control+Enter');
    await expect(threadRow(page, /invoice export/)).toBeVisible();
    // Both finish in the background and are marked unread: nobody has seen them.
    await expect(projectBlock(page, 'billing').getByRole('img', { name: 'Unread' })).toHaveCount(
      2,
      {
        timeout: 30_000,
      },
    );

    // A folder that is not a repository is a project too: there is no worktree or branch to choose.
    const plain = box.folder('notes');
    await addProject(app, page, plain);
    await expect(projectBlock(page, 'notes')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Project: notes' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Workspace:/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Base branch:/ })).toHaveCount(0);
    await send(page, 'Summarize these notes');
    await expect(page.getByText('That is all.')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-control="place-branch"]')).toHaveCount(0);

    // Projects are put in the person's order by dragging one over another.
    await expect(page.locator('[data-project]').first()).toContainText('billing');
    await projectBlock(page, 'notes')
      .locator('.code-project-head')
      .dragTo(projectBlock(page, 'billing').locator('.code-project-head'), {
        targetPosition: { x: 40, y: 3 },
      });
    await expect(page.locator('[data-project]').first()).toContainText('notes');
    await expect(page.locator('[data-project]').nth(1)).toContainText('billing');

    // Opening a thread reads it.
    await threadRow(page, /retry policy/).click();
    await expect(page.getByText('That is all.')).toBeVisible({ timeout: 30_000 });
    await expect(projectBlock(page, 'billing').getByRole('img', { name: 'Unread' })).toHaveCount(1);

    // Rename from the row's menu, in place.
    await threadRow(page, /retry policy/).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    const rename = sidebar(page).getByRole('textbox', { name: 'Rename' });
    await rename.fill('Retries');
    await page.keyboard.press('Enter');
    await expect(threadRow(page, 'Retries')).toBeVisible();

    // The keys walk the list as it is drawn.
    await page.keyboard.press('Alt+1');
    const first = await page
      .locator('[data-project] [data-thread] .ui-row-title')
      .first()
      .textContent();
    await expect(page.locator('.code-title')).toHaveText(first ?? '');
    await page.keyboard.press('Alt+ArrowDown');
    await expect(page.locator('.code-title')).not.toHaveText(first ?? '');

    // Search finds a thread by what it is called and a project by its name.
    await page.keyboard.press('Control+Shift+f');
    const search = sidebar(page).getByRole('combobox', { name: 'Search threads and projects' });
    await search.fill('retr');
    await expect(
      sidebar(page).locator('#code-search-results').locator('.code-found, .ui-row'),
    ).toHaveCount(1);
    await page.keyboard.press('Enter');
    await expect(page.locator('.code-title')).toHaveText('Retries');
    // An opened thread offers the caret to its message box a frame later, and again when its
    // tool becomes ready. A search opened in between keeps the caret: an empty search field
    // that lost it would close under the person's hands.
    await page.keyboard.press('Control+Shift+f');
    await expect(search).toBeFocused();
    // The same with a thread opened from the keyboard while the search is open and still empty:
    // the thread opens behind it and the caret stays where the person is typing.
    await page.keyboard.press('Alt+1');
    await expect(page.locator('.code-title')).toHaveText(first ?? '');
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await expect(search).toBeFocused();
    await search.fill('zzz');
    await expect(sidebar(page).getByText('Nothing matches')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(search).toHaveCount(0);

    // A thread holds what it changed in its own worktree, and deleting it says what is lost.
    // Its folder is the one on its branch (worktrees made ahead are named before the thread is).
    const blocks = box.git(repo, 'worktree', 'list', '--porcelain').split(/\r?\n\r?\n/);
    const block = blocks.find((entry) => /^branch refs\/heads\/\S*retry/m.test(entry));
    const treePath = /^worktree (.+)$/m.exec(block ?? '')?.[1]?.trim() ?? '';
    expect(treePath).not.toBe('');
    writeFileSync(join(treePath, 'draft.md'), 'not committed\n');
    await threadRow(page, 'Retries').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toContainText('Delete the thread “Retries”?');
    await expect(confirm).toContainText('The conversation and its worktree are deleted.');
    // What the worktree holds is read from disk and said on its own line.
    await expect(confirm).toContainText('1 uncommitted file is lost with it');
    // Saying no keeps everything.
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(threadRow(page, 'Retries')).toBeVisible();
    expect(existsSync(join(treePath, 'draft.md'))).toBe(true);

    // Two picked with Ctrl are archived together; Archived is a filter.
    await threadRow(page, 'Retries').click();
    await threadRow(page, /invoice export/).click({ modifiers: ['Control'] });
    await threadRow(page, /invoice export/).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Archive 2 threads' }).click();
    await expect(projectBlock(page, 'billing').locator('[data-thread]')).toHaveCount(0);
    // The worktree with work that was not committed is kept; the clean one is gone.
    expect(existsSync(join(treePath, 'draft.md'))).toBe(true);
    await sidebar(page).getByRole('button', { name: 'Show archived' }).click();
    await expect(projectBlock(page, 'billing').locator('[data-thread][data-archived]')).toHaveCount(
      2,
    );
    await threadRow(page, 'Retries').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Restore' }).click();
    await expect(
      projectBlock(page, 'billing').locator('[data-thread]:not([data-archived])'),
    ).toHaveCount(1);

    // Deleting for real removes the thread and its worktree, once what goes with it was named: a
    // yes that comes before the disk answered is asked again, never taken for a yes to a loss.
    await threadRow(page, 'Retries').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await expect(confirm).toContainText('1 uncommitted file is lost with it');
    await confirm.getByRole('button', { name: 'Delete' }).click();
    await expect(confirm).toHaveCount(0);
    await expect(threadRow(page, 'Retries')).toHaveCount(0);
    await expect.poll(() => existsSync(treePath), { timeout: 15_000 }).toBe(false);

    // The palette knows the section: a thread by its name, a new one in each project.
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await palette.getByRole('combobox').fill('notes');
    await expect(palette.getByRole('option', { name: 'New thread in notes' })).toBeVisible();
    await palette.getByRole('option', { name: /Summarize these notes/ }).click();
    await expect(page.getByText('Summarize these notes').first()).toBeVisible();
    await expect(page.locator('[data-control="place-project"]')).toContainText('notes');

    // Removing a project says what goes with it and leaves the folder alone.
    await projectBlock(page, 'notes').locator('.code-project-head').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Remove', exact: true }).click();
    const removal = page.getByRole('alertdialog');
    await expect(removal).toContainText('Remove the project “notes”?');
    await expect(removal).toContainText('The folder and its files stay where they are');
    await removal.getByRole('button', { name: 'Remove' }).click();
    await expect(projectBlock(page, 'notes')).toHaveCount(0);
    expect(existsSync(join(plain, 'notes.txt'))).toBe(true);
    await expect(page.getByRole('heading', { name: NEW_THREAD })).toBeVisible();
  } finally {
    await app?.close();
    removeDir(dataDir);
    removeDir(box.dir);
  }
});

test('the side panel comes with a started thread, and each thread keeps its own', async () => {
  const dataDir = tempDataDir();
  const box = gitBox();
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({ dataDir, env: box.env }));
    const repo = box.repo('gateway');
    await addProject(app, page, repo);
    await expect(page.getByRole('button', { name: 'Workspace: New worktree' })).toBeVisible();
    await send(page, 'Describe the gateway');
    await expect(page.getByText('That is all.')).toBeVisible({ timeout: 30_000 });
    const branch = 'demo-describe-the-gateway';
    await expect(page.locator('[data-control="place-branch"]')).toContainText(branch);
    // The section registers its side panel: a started thread has the toggle, closed until asked for.
    const toggle = page.locator('.code-head').getByRole('button', { name: 'Toggle side panel' });
    const panel = page.locator('.shell-panel');
    await expect(toggle).toBeVisible();
    await expect(panel).toHaveCount(0);
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await palette.getByRole('combobox').fill('toggle side panel');
    await expect(palette.locator('.ui-menu-label', { hasText: /^View$/ })).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(palette).toHaveCount(0);

    // Opened with the mouse: the panel comes with the thread's tabs.
    await toggle.click();
    await expect(panel).toBeVisible();
    await expect(panel.locator('.dock-tab').first()).toBeVisible({ timeout: 20_000 });

    // The empty thread has no folder to show: the panel and its toggle are gone with it.
    await page.keyboard.press('Control+n');
    await expect(page.getByRole('heading', { name: NEW_THREAD })).toBeVisible();
    await expect(panel).toHaveCount(0);
    await expect(toggle).toHaveCount(0);

    // Another thread takes the panel as it is: open, with its own tabs.
    await page.getByRole('button', { name: 'Workspace: New worktree' }).click();
    await page.getByRole('menuitemradio', { name: 'Project folder' }).click();
    await send(page, 'List the routes');
    await expect(page.getByText('That is all.')).toBeVisible({ timeout: 30_000 });
    await expect(panel.locator('.dock-tab').first()).toBeVisible({ timeout: 20_000 });

    // Closing it here is this thread's choice: the first thread still has its panel.
    await toggle.click();
    await expect(panel).toHaveCount(0);
    await threadRow(page, /Describe the gateway/).click();
    await expect(page.locator('.code-title')).toHaveText(/Describe the gateway/);
    await expect(toggle).toBeVisible();
    await expect(panel).toBeVisible();
    await threadRow(page, /List the routes/).click();
    await expect(page.locator('.code-title')).toHaveText(/List the routes/);
    await expect(panel).toHaveCount(0);
  } finally {
    await app?.close();
    removeDir(dataDir);
    removeDir(box.dir);
  }
});

/** Snapshots taken so far in a repository: each is kept by a ref of its own. */
function snapshotCount(box: GitBox, repo: string): number {
  return box
    .git(repo, 'for-each-ref', '--format=%(refname)', 'refs/complot/snapshots')
    .split(String.fromCharCode(10))
    .filter((line) => line.trim() !== '').length;
}

test('a thread acts on its own turns: a question, retry, edit with the files put back, fork, and a suggestion', async () => {
  const dataDir = tempDataDir();
  const box = gitBox();
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({ dataDir, env: box.env }));
    // Settings has a Code page only once there is a project to set up.
    const settings = page.getByRole('dialog', { name: 'Settings' });
    const settingsPages = (): Promise<(string | null)[]> =>
      settings
        .locator('.settings-nav-item')
        .evaluateAll((items) => items.map((item) => item.getAttribute('data-page')));
    await page.keyboard.press('Control+,');
    await expect(settings).toBeVisible();
    expect(await settingsPages()).not.toContain('code');
    await page.keyboard.press('Escape');
    await expect(settings).toHaveCount(0);

    const repo = box.repo('ledger');
    await addProject(app, page, repo);
    await page.keyboard.press('Control+,');
    await expect(settings).toBeVisible();
    // The dialog reads the projects again as it opens.
    await expect.poll(settingsPages, { timeout: 10_000 }).toContain('code');
    const listed = await settingsPages();
    // Its place is among the tools' pages: after the models, before git.
    expect(listed.indexOf('code')).toBeGreaterThan(listed.indexOf('models'));
    expect(listed.indexOf('code')).toBeLessThan(listed.indexOf('git'));
    await settings.locator('.settings-nav-item[data-page="code"]').click();
    await expect(settings.locator('#settings-page-title')).toHaveText('Code');
    await expect(settings).toContainText('ledger');
    await page.keyboard.press('Escape');
    await expect(settings).toHaveCount(0);
    const main = page.locator('.code-main');
    const threads = page.locator('[data-project] [data-thread]');

    // A clean project has nothing real to suggest.
    await expect(page.getByRole('heading', { name: NEW_THREAD })).toBeVisible();
    await expect(main.getByText('Review the changes in ledger')).toHaveCount(0);

    // This thread works in the project folder itself: the choice is one menu away and is kept.
    await page.getByRole('button', { name: 'Workspace: New worktree' }).click();
    await page.getByRole('menuitemradio', { name: 'Project folder' }).click();
    await expect(page.getByRole('button', { name: 'Workspace: Project folder' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Base branch:/ })).toHaveCount(0);

    await send(page, 'Please approve this command');
    const allow = page.getByRole('button', { name: 'Allow', exact: true });
    await expect(allow).toBeVisible({ timeout: 30_000 });
    // The branch under the box is the one the folder is on.
    await expect(page.locator('[data-control="place-branch"]')).toContainText('main');
    // The snapshot that opens the turn exists; what is written from here on is the turn's.
    await expect.poll(() => snapshotCount(box, repo), { timeout: 15_000 }).toBe(1);
    writeFileSync(join(repo, 'ledger.md'), 'written during the turn');
    await allow.click();
    await expect(main.getByText('The command ran.')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.th-footer button', { hasText: '1 file' })).toBeVisible({
      timeout: 15_000,
    });

    // A question is answered where it is asked.
    await send(page, 'I have a question for you');
    const card = page.locator('.th-request').last();
    await expect(card).toContainText('Which color should the button be?', { timeout: 30_000 });
    await expect(sidebar(page).locator('[data-thread][data-attention="needs"]')).toBeVisible();
    await card.getByRole('radio', { name: /Blue/ }).click();
    await card.getByRole('button', { name: 'Send answer' }).click();
    await expect(main.getByText(/You picked blue/i)).toBeVisible({ timeout: 30_000 });
    await expect(sidebar(page).locator('[data-thread][data-attention="needs"]')).toHaveCount(0);

    // A turn that fails says why, the thread asks for the person, and Retry sends the message again.
    await send(page, 'Now fail on purpose');
    await expect(main.getByText('The demo tool failed on purpose')).toBeVisible({
      timeout: 30_000,
    });
    await expect(sidebar(page).locator('[data-thread][data-attention="needs"]')).toBeVisible();
    await main.getByRole('button', { name: 'Retry' }).click();
    await expect(main.getByText('The demo tool failed on purpose')).toHaveCount(2, {
      timeout: 30_000,
    });
    await expect(main.getByText('Now fail on purpose', { exact: true })).toHaveCount(2);

    // Editing an earlier message brings it back to the composer and offers the files as they
    // were before it.
    await main.getByText('Please approve this command', { exact: true }).hover();
    await main.getByRole('button', { name: 'Edit message' }).first().click();
    await expect(editor(page)).toContainText('Please approve this command');
    const restore = page.getByRole('alertdialog');
    // Git reads the folder first, to say how many files would go back.
    await expect(restore).toContainText('Put the files back too?', { timeout: 15_000 });
    await expect(restore).toContainText('Since this message 1 file changed.');
    await restore.getByRole('button', { name: 'Put files back' }).click();
    await expect(page.getByText('1 file put back')).toBeVisible({ timeout: 30_000 });
    expect(existsSync(join(repo, 'ledger.md'))).toBe(false);
    await editor(page).click();
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Backspace');
    await expect(editor(page)).toHaveText('');

    // A fork is a thread of its own with the conversation so far.
    await expect(threads).toHaveCount(1);
    await main.getByRole('button', { name: 'Fork from here' }).click();
    await expect(threads).toHaveCount(2);
    await expect(main.getByText('Please approve this command', { exact: true })).toBeVisible();
    await send(page, 'Carry on in the fork');
    await expect(main.getByText('That is all.')).toBeVisible({ timeout: 30_000 });
    // The other thread did not get the message.
    await threads.nth(1).click();
    await expect(main.getByText('The demo tool failed on purpose')).toHaveCount(2);
    await expect(main.getByText('Carry on in the fork')).toHaveCount(0);

    // The empty thread offers the next steps in their order: what failed, the last thread, and
    // last the changes nobody committed, written a moment before the screen opened.
    writeFileSync(join(repo, 'todo.md'), 'left over');
    await page.keyboard.press('Control+n');
    const steps = main.locator('.th-suggestion');
    await expect(steps).toHaveCount(3, { timeout: 15_000 });
    await expect(steps.nth(0)).toContainText('Failed');
    await expect(steps.nth(1)).toContainText('Last thread');
    const offer = main.getByRole('button', { name: 'Review the changes in ledger' });
    await expect(steps.nth(2)).toContainText('Review the changes in ledger');
    await expect(offer).toBeVisible();
    // Taking it starts the review in the project folder.
    await offer.click();
    await expect(threads).toHaveCount(3);
    await expect(main.getByText('That is all.')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-control="place-branch"]')).toContainText('main');
    expect(box.git(repo, 'worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1);
  } finally {
    await app?.close();
    removeDir(dataDir);
    removeDir(box.dir);
  }
});

/** The host's log lines after `from` (epoch ms) with this message. */
function hostLines(dataDir: string, msg: string, from = 0): { at: number }[] {
  const file = join(dataDir, 'logs', 'host.log');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line) as { time: string; msg: string })
    .filter((line) => line.msg === msg)
    .map((line) => ({ at: Date.parse(line.time) }))
    .filter((line) => line.at >= from);
}

test('a project is there at once, and a thread in a new worktree starts within a second of Send', async () => {
  const dataDir = tempDataDir();
  const box = gitBox();
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({ dataDir, env: box.env }));
    const repo = box.repo('swift');
    const remote = join(box.dir, 'swift.git');
    box.git(box.dir, 'init', '--quiet', '--bare', '--initial-branch=main', remote);
    box.git(repo, 'remote', 'add', 'origin', remote);
    box.git(repo, 'push', '--quiet', '-u', 'origin', 'main');

    // The row and the composer come at once: typing does not wait for the folder to be read.
    await addProject(app, page, repo);
    await expect(projectBlock(page, 'swift')).toBeVisible();
    await editor(page).click();
    await page.keyboard.type('Explain the retry policy');
    await expect(editor(page)).toHaveText('Explain the retry policy');
    // What the folder is fills its place when it is known.
    await expect(page.getByRole('button', { name: 'Workspace: New worktree' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Base branch: main' })).toBeVisible();
    await expect(page.locator('.composer-context-note')).toHaveCount(0);

    // While the person writes, a worktree is made ahead.
    await expect
      .poll(() => hostLines(dataDir, 'spare worktree ready').length, { timeout: 60_000 })
      .toBe(1);

    // Send: within a second the message stands in the thread and the tool has it, in the worktree.
    await page.evaluate(() => {
      const seen: Record<string, number> = {};
      const look = (): void => {
        const at = Date.now();
        if (seen.message === undefined && document.querySelector('.code-main .th-user-text')) {
          seen.message = at;
        }
        if (
          seen.running === undefined &&
          document.querySelector('.code-main .th-item[data-kind="working"]')
        ) {
          seen.running = at;
        }
      };
      new MutationObserver(look).observe(document.body, { subtree: true, childList: true });
      document.addEventListener(
        'keydown',
        (event) => {
          if (event.key === 'Enter') seen.sent ??= Date.now();
        },
        { capture: true },
      );
      (window as unknown as { __speed: Record<string, number> }).__speed = seen;
    });
    await page.keyboard.press('Enter');
    const main = page.locator('.code-main');
    await expect(main.getByText('That is all.')).toBeVisible({ timeout: 30_000 });
    const seen = await page.evaluate(
      () => (window as unknown as { __speed: Record<string, number> }).__speed,
    );
    const sent = seen.sent ?? 0;
    const opened = hostLines(dataDir, 'session opened', sent)[0]?.at ?? Number.POSITIVE_INFINITY;
    expect((seen.message ?? Number.POSITIVE_INFINITY) - sent).toBeLessThan(1000);
    expect((seen.running ?? Number.POSITIVE_INFINITY) - sent).toBeLessThan(1000);
    expect(opened - sent).toBeLessThan(1000);

    // It ran in the worktree made ahead, on a branch of its own, and none is left waiting.
    const trees = box.git(repo, 'worktree', 'list', '--porcelain').split(/\r?\n\r?\n/);
    expect(trees.filter((block) => block.startsWith('worktree '))).toHaveLength(2);
    expect(trees.some((block) => block.includes('detached'))).toBe(false);
    await expect(page.locator('[data-control="place-branch"]')).toContainText(
      'explain-the-retry-policy',
    );
  } finally {
    await app?.close();
    removeDir(dataDir);
    removeDir(box.dir);
  }
});

test('a worktree that cannot be made keeps the thread and offers the project folder; a thread needs no project', async () => {
  const dataDir = tempDataDir();
  const box = gitBox();
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({ dataDir, env: box.env }));
    const repo = box.repo('atlas');
    // Where worktrees are made there is a file in the way: none can be created, ahead of time or at Send.
    expect(existsSync(join(dataDir, 'worktrees'))).toBe(false);
    writeFileSync(join(dataDir, 'worktrees'), 'not a folder');
    await addProject(app, page, repo);
    const main = page.locator('.code-main');
    const threads = page.locator('[data-project] [data-thread]');
    const needs = sidebar(page).locator('[data-thread][data-attention="needs"]');
    await expect(page.getByRole('button', { name: 'Workspace: New worktree' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Base branch: main' })).toBeVisible();
    await send(page, 'Fix the tests');

    // The thread stays with its message, says what failed, and offers two ways on.
    const inFolder = main.getByRole('button', { name: 'Use the project folder' });
    await expect(inFolder).toBeVisible({ timeout: 30_000 });
    // One line in words: git's own text (a path in it) stays in the log.
    await expect(main.locator('.code-prep-text')).toHaveText('The worktree could not be created');
    await expect(main.getByRole('button', { name: 'Try again' })).toBeVisible();
    const message = main.locator('.th-user-text', { hasText: 'Fix the tests' });
    await expect(message).toHaveCount(1);
    await expect(threads).toHaveCount(1);
    await expect(needs).toHaveCount(1);
    await expect(main.getByText('That is all.')).toHaveCount(0);

    // In the project folder the same message goes out, and no worktree is left behind.
    await inFolder.click();
    await expect(main.getByText('That is all.')).toBeVisible({ timeout: 30_000 });
    await expect(inFolder).toHaveCount(0);
    await expect(needs).toHaveCount(0);
    await expect(page.locator('[data-control="place-branch"]')).toContainText('main');
    await expect(message).toHaveCount(1);
    expect(box.git(repo, 'worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(1);

    // A thread needs no project: it works in a folder of its own under the data folder.
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await palette.getByRole('combobox').fill('no project');
    await palette.getByRole('option', { name: 'New thread, no project' }).click();
    await expect(page.getByRole('heading', { name: NEW_THREAD })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Workspace:/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Base branch:/ })).toHaveCount(0);
    await send(page, 'Just say hello');
    await expect(main.getByText('That is all.')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-control="place-branch"]')).toHaveCount(0);
    await expect(threads).toHaveCount(1);
    await expect(
      sidebar(page).locator('section', { hasText: 'No project' }).locator('[data-thread]'),
    ).toHaveCount(1);
    expect(existsSync(join(dataDir, 'scratch'))).toBe(true);
  } finally {
    await app?.close();
    removeDir(dataDir);
    removeDir(box.dir);
  }
});

/** Where the toast on screen is, against what it must keep clear of in the title bar. */
interface ToastPlace {
  readonly toast: { left: number; right: number; top: number; bottom: number };
  /** The right edge of the section switch. */
  readonly switchEnd: number;
  /** The left edge of whatever stands at the other end: a tool of the bar, else the caption buttons. */
  readonly endStart: number;
  readonly barBottom: number;
  readonly width: number;
  readonly layerDrag: string;
  readonly toastDrag: string;
}

const toastPlace = (page: Page): Promise<ToastPlace | null> =>
  page.evaluate(() => {
    const bar = document.querySelector('.shell-titlebar');
    const layer = document.querySelector('.ui-toasts');
    const toast = layer?.querySelector('.ui-toast');
    const seg = bar?.querySelector('.ui-seg');
    if (bar == null || layer == null || toast == null || seg == null) return null;
    const box = toast.getBoundingClientRect();
    const whole = bar.getBoundingClientRect();
    const tool = bar.querySelector('.shell-tools')?.firstElementChild;
    const drag = (element: Element): string =>
      getComputedStyle(element).getPropertyValue('-webkit-app-region') ||
      getComputedStyle(element).getPropertyValue('app-region');
    return {
      toast: { left: box.left, right: box.right, top: box.top, bottom: box.bottom },
      switchEnd: seg.getBoundingClientRect().right,
      endStart:
        tool == null
          ? whole.right - Number.parseFloat(getComputedStyle(bar).paddingRight)
          : tool.getBoundingClientRect().left,
      barBottom: whole.bottom,
      width: window.innerWidth,
      layerDrag: drag(layer),
      toastDrag: drag(toast),
    };
  });

test('a toast stands alone in the free middle of the title bar, at every width', async () => {
  const dataDir = tempDataDir();
  const box = gitBox();
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    // A finished thread says so with a line in the app, wherever the window is.
    ({ app, page } = await launchApp({
      dataDir,
      env: box.env,
      settings: { 'notify.done': 'inApp' },
    }));
    const running = app;
    await addProject(app, page, box.repo('billing'));
    await expect(projectBlock(page, 'billing')).toBeVisible();

    // The window goes to the background: the clock of a toast stands still, so each one is
    // there to be measured for as long as this case needs. Every toast that is ever in the
    // layer is counted from here on.
    await page.evaluate(() => {
      window.dispatchEvent(new Event('blur'));
      const layer = document.querySelector('.ui-toasts');
      const seen = { most: 0, names: [] as string[] };
      (window as unknown as { toastsSeen: typeof seen }).toastsSeen = seen;
      if (layer === null) return;
      new MutationObserver(() => {
        const now = [...layer.querySelectorAll('.ui-toast')];
        seen.most = Math.max(seen.most, now.length);
        for (const toast of now) {
          const name = toast.querySelector('.ui-toast-about')?.textContent ?? '';
          if (seen.names.at(-1) !== name) seen.names.push(name);
        }
      }).observe(layer, { childList: true, subtree: true });
    });

    // Three threads finish in the background: three lines, and one place for them.
    const asked = ['Explain the retry policy', 'Write the invoice export', 'Describe the gateway'];
    for (const text of asked) {
      await send(page, text, 'Control+Enter');
      await expect(threadRow(page, text)).toBeVisible();
    }
    await expect(projectBlock(page, 'billing').getByRole('img', { name: 'Unread' })).toHaveCount(
      3,
      { timeout: 60_000 },
    );
    const toasts = page.locator('.ui-toasts .ui-toast');
    await expect(toasts).toHaveCount(1);
    const first = (await toasts.locator('.ui-toast-about').textContent()) ?? '';
    expect(first).not.toBe('');

    // At the size the window opens with, at 720, and at the narrowest the app allows: inside
    // the bar, a gap away from the section switch and from what stands at the other end.
    const size = await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      return { now: win?.getSize() ?? [1280, 800], least: win?.getMinimumSize() ?? [420, 520] };
    });
    const widths = [size.now[0] ?? 1280, 720, size.least[0] ?? 420];
    for (const width of widths) {
      await running.evaluate(
        ({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0]?.setSize(s.width, s.height),
        { width, height: Math.max(size.least[1] ?? 520, 600) },
      );
      await expect.poll(async () => (await toastPlace(page))?.width).toBe(width);
      // The box follows the bar a frame after the window's size.
      await expect
        .poll(async () => {
          const place = await toastPlace(page);
          return place !== null && place.toast.right <= place.endStart - 8 + 0.5;
        })
        .toBe(true);
      const place = await toastPlace(page);
      if (place === null) throw new Error(`no toast at ${width}`);
      expect(place.toast.left).toBeGreaterThanOrEqual(place.switchEnd + 8 - 0.5);
      expect(place.toast.right).toBeLessThanOrEqual(place.endStart - 8 + 0.5);
      expect(place.toast.right).toBeGreaterThan(place.toast.left);
      expect(place.toast.top).toBeGreaterThanOrEqual(0);
      expect(place.toast.bottom).toBeLessThanOrEqual(place.barBottom);
      // The window is dragged by the bar all around the toast: only the toast is taken out.
      expect(place.toastDrag).toBe('no-drag');
      expect(place.layerDrag).not.toBe('no-drag');
      await expect(toasts).toHaveCount(1);
    }
    await running.evaluate(
      ({ BrowserWindow }, s) => BrowserWindow.getAllWindows()[0]?.setSize(s.width, s.height),
      { width: size.now[0] ?? 1280, height: size.now[1] ?? 800 },
    );
    await expect.poll(async () => (await toastPlace(page))?.width).toBe(size.now[0] ?? 1280);

    // Closing the one on screen brings the next, in the same place, until none is left.
    const names = [first];
    for (let turn = 0; turn < 2; turn++) {
      await toasts.getByRole('button', { name: 'Close' }).click();
      await expect(toasts.locator('.ui-toast-about')).not.toHaveText(names.at(-1) ?? '');
      await expect(toasts).toHaveCount(1);
      names.push((await toasts.locator('.ui-toast-about').textContent()) ?? '');
    }
    await toasts.getByRole('button', { name: 'Close' }).click();
    await expect(toasts).toHaveCount(0);

    // Each thread had its line, one at a time: never two in the layer.
    const seen = await page.evaluate(
      () => (window as unknown as { toastsSeen: { most: number; names: string[] } }).toastsSeen,
    );
    expect(seen.most).toBe(1);
    expect(seen.names).toEqual(names);
    for (const text of asked) expect(names.some((name) => name.includes(text))).toBe(true);
  } finally {
    await app?.close();
    removeDir(dataDir);
    removeDir(box.dir);
  }
});
