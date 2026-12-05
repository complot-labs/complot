import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { launchApp, removeDir, tempDataDir } from '../../scripts/lib/app.ts';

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
    await expect(
      sidebar(page).getByText('Add a project folder to work on its code.'),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'What are we building?' })).toBeVisible();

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
    await expect(page.locator('.code-branch')).toContainText(branch);
    // The worktree is real: a folder under the data folder, on a branch of the repository.
    expect(box.git(repo, 'worktree', 'list', '--porcelain')).toContain(`refs/heads/${branch}`);
    expect(existsSync(join(dataDir, 'worktrees'))).toBe(true);
    expect(box.git(repo, 'status', '--porcelain').trim()).toBe('');
    // While the turn waits a file appears in the worktree, as a tool would write it.
    const tree = worktreeOf(box, repo, branch);
    writeFileSync(join(tree, 'notes.md'), 'written during the turn\n');
    // A thread that waits for the person is listed first, and the title bar names it.
    const needs = sidebar(page).locator('section', { hasText: 'Needs you' });
    await expect(needs.locator('[data-thread]')).toHaveCount(1);
    await expect(page.locator('.shell-crumbs')).toContainText('storefront');

    // A message sent while the turn waits is queued, not lost and not sent over the request.
    await send(page, 'Then tell me what changed');
    await expect(page.getByText('Queued 1')).toBeVisible();

    // The answer to the request lets the turn end; the queued message goes out by itself
    // and its answer streams in.
    await allow.click();
    await expect(page.getByText('The command ran.')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('That is all.')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Queued 1')).toHaveCount(0);
    await expect(needs).toHaveCount(0);

    // The turn says what it changed on disk, measured between its two snapshots; the thread's
    // row counts what its worktree holds uncommitted.
    const changed = page.locator('.th-footer button', { hasText: '1 file' });
    await expect(changed).toBeVisible({ timeout: 15_000 });
    await expect(threadRow(page, /approve the status check/).locator('.code-add')).toHaveText('+1');
    await changed.click();
    const changes = page.getByRole('dialog', { name: 'Changes in this turn' });
    await expect(changes).toContainText('notes.md');
    // Undoing the turn puts the folder back as it was before it.
    await changes.getByRole('button', { name: 'Undo changes' }).click();
    const undo = page.getByRole('alertdialog');
    await expect(undo).toContainText('Undo the file changes of this turn?');
    await undo.getByRole('button', { name: 'Undo changes' }).click();
    await expect(page.getByText('1 file put back.')).toBeVisible({ timeout: 15_000 });
    expect(existsSync(join(tree, 'notes.md'))).toBe(false);
    await expect(threadRow(page, /approve the status check/).locator('.code-add')).toHaveCount(0);

    // A long answer is seen while it streams, and stops when the person says so.
    await send(page, 'Give me the slow answer');
    await expect(page.getByText(/Line 2 of a long answer/)).toBeVisible({ timeout: 30_000 });
    await expect(sidebar(page).locator('section', { hasText: 'Working' })).toBeVisible();
    await page.keyboard.press('Control+.');
    await expect(page.getByText('Interrupted')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/Line 40 of a long answer/)).toHaveCount(0);
    await expect(sidebar(page).locator('section', { hasText: 'Working' })).toHaveCount(0);

    // The title is renamed where it stands, and the sidebar follows.
    await page.locator('.code-title').dblclick();
    await page.locator('.code-title-edit').fill('Status check');
    await page.keyboard.press('Enter');
    await expect(threadRow(page, 'Status check')).toBeVisible();

    // A half-written message stays with its thread.
    await editor(page).click();
    await page.keyboard.type('half a thought');
    await page.keyboard.press('Control+n');
    await expect(page.getByRole('heading', { name: 'What are we building?' })).toBeVisible();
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
    await expect(page.locator('.code-branch')).toContainText(branch);
    await expect(page.getByText('Please approve the status check')).toBeVisible();
    await expect(page.getByText('That is all.')).toBeVisible();
    await expect(page.getByText('Interrupted')).toBeVisible();
    await expect(editor(page)).toContainText('half a thought');
    await expect(sidebar(page).getByText('Needs you')).toHaveCount(0);
    await expect(sidebar(page).getByText('Working')).toHaveCount(0);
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
    await expect(page.getByRole('heading', { name: 'What are we building?' })).toBeVisible();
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
    await expect(page.locator('.code-branch')).toHaveCount(0);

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
    await expect(sidebar(page).locator('#code-search-results .ui-row')).toHaveCount(1);
    await page.keyboard.press('Enter');
    await expect(page.locator('.code-title')).toHaveText('Retries');
    await page.keyboard.press('Control+Shift+f');
    await search.fill('zzz');
    await expect(sidebar(page).getByText('Nothing matches.')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(search).toHaveCount(0);

    // What a thread changed in its own worktree shows on its row, and deleting says what is lost.
    const trees = join(dataDir, 'worktrees');
    const tree = readdirSync(trees, { recursive: true, withFileTypes: true }).find(
      (entry) => entry.isDirectory() && /retry/.test(entry.name),
    );
    expect(tree).toBeDefined();
    const treePath = join(tree?.parentPath ?? '', tree?.name ?? '');
    writeFileSync(join(treePath, 'draft.md'), 'not committed\n');
    await threadRow(page, 'Retries').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toContainText('Delete the thread “Retries”?');
    await expect(confirm).toContainText(
      'The conversation and its worktree are deleted, with 1 uncommitted file.',
    );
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

    // Deleting for real removes the thread and its worktree.
    await threadRow(page, 'Retries').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Delete' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await expect(threadRow(page, 'Retries')).toHaveCount(0);
    await expect.poll(() => existsSync(treePath), { timeout: 15_000 }).toBe(false);

    // The palette knows the section: a thread by its name, a new one in each project.
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await palette.getByRole('combobox').fill('notes');
    await expect(palette.getByRole('option', { name: 'New thread in notes' })).toBeVisible();
    await palette.getByRole('option', { name: /Summarize these notes/ }).click();
    await expect(page.getByText('Summarize these notes').first()).toBeVisible();
    await expect(page.locator('.shell-crumbs')).toContainText('notes');

    // Removing a project says what goes with it and leaves the folder alone.
    await projectBlock(page, 'notes').locator('.code-project-head').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Remove project' }).click();
    const removal = page.getByRole('alertdialog');
    await expect(removal).toContainText('Remove the project “notes”?');
    await expect(removal).toContainText('The folder and its files stay where they are.');
    await removal.getByRole('button', { name: 'Remove' }).click();
    await expect(projectBlock(page, 'notes')).toHaveCount(0);
    expect(existsSync(join(plain, 'notes.txt'))).toBe(true);
    await expect(page.getByRole('heading', { name: 'What are we building?' })).toBeVisible();
  } finally {
    await app?.close();
    removeDir(dataDir);
    removeDir(box.dir);
  }
});

test('the side panel exists only with something registered, and gets the thread on screen', async () => {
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
    await expect(page.locator('.code-branch')).toContainText(branch);
    const tree = worktreeOf(box, repo, branch);

    // The shipped section registers nothing: no toggle, and the key opens nothing.
    const toggle = page.locator('.code-head').getByRole('button', { name: 'Toggle side panel' });
    await expect(toggle).toHaveCount(0);
    await page.keyboard.press('Control+Alt+b');
    await expect(page.locator('.shell-panel')).toHaveCount(0);
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    // Settings still lists the key so it can be bound; the command to toggle is not offered.
    const viewGroup = palette.locator('.ui-menu-label', { hasText: /^View$/ });
    await palette.getByRole('combobox').fill('toggle side panel');
    await expect(palette.getByRole('option').first()).toBeVisible();
    await expect(viewGroup).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(palette).toHaveCount(0);

    // A development page registers a stand-in for this window.
    await page.evaluate(() => {
      window.location.hash = '#/dev/code/panel';
    });
    await expect(page.locator('[data-dev-panel-state]')).toContainText('is registered');
    await page.evaluate(() => {
      window.location.hash = '#/';
    });

    // Now the thread has a panel: the toggle is in its header and the body gets the thread's folder.
    await expect(page.locator('.code-title')).toHaveText(/Describe the gateway/);
    await expect(toggle).toBeVisible();
    const panel = page.locator('.shell-panel');
    await expect(panel).toHaveCount(0);
    await page.keyboard.press('Control+k');
    await palette.getByRole('combobox').fill('toggle side panel');
    await expect(viewGroup).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(palette).toHaveCount(0);
    // Opened with the mouse: the panel slides in.
    await toggle.click();
    await expect(panel.locator('[data-dev-panel-repository]')).toHaveText('yes');
    const shown = (await panel.locator('[data-dev-panel-folder]').textContent()) ?? '';
    expect(shown.replaceAll('/', '|').replaceAll(String.fromCharCode(92), '|').toLowerCase()).toBe(
      tree.replaceAll('/', '|').replaceAll(String.fromCharCode(92), '|').toLowerCase(),
    );
    const firstThread = await panel.locator('[data-dev-panel-thread]').textContent();

    // The empty thread has no folder to show: the panel and its toggle are gone with it.
    await page.keyboard.press('Control+n');
    await expect(page.getByRole('heading', { name: 'What are we building?' })).toBeVisible();
    await expect(panel).toHaveCount(0);
    await expect(toggle).toHaveCount(0);

    // Another thread: the same panel, told about the thread now on screen.
    await page.getByRole('button', { name: 'Workspace: New worktree' }).click();
    await page.getByRole('menuitemradio', { name: 'Project folder' }).click();
    await send(page, 'List the routes');
    await expect(page.getByText('That is all.')).toBeVisible({ timeout: 30_000 });
    await expect(panel.locator('[data-dev-panel-thread]')).not.toHaveText(firstThread ?? '');
    const second = (await panel.locator('[data-dev-panel-folder]').textContent()) ?? '';
    expect(second.replaceAll('/', '|').replaceAll(String.fromCharCode(92), '|').toLowerCase()).toBe(
      repo.replaceAll('/', '|').replaceAll(String.fromCharCode(92), '|').toLowerCase(),
    );

    // Closing it is the person's choice and stays closed for the next thread.
    await toggle.click();
    await expect(panel).toHaveCount(0);
    await threadRow(page, /Describe the gateway/).click();
    await expect(page.locator('.code-title')).toHaveText(/Describe the gateway/);
    await expect(toggle).toBeVisible();
    await expect(panel).toHaveCount(0);
  } finally {
    await app?.close();
    removeDir(dataDir);
    removeDir(box.dir);
  }
});
