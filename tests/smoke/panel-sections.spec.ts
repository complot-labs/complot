import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { hostPid, launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';

/**
 * Each section keeps its own side panel. Recorded: the panel in Agents was set
 * wide, a trip to Code and back left it at the width (and the open state) of
 * the Code thread on screen, because both sections read one pair of settings
 * and Code puts its thread's own panel into that pair whenever it comes back.
 */

const grip = (page: Page, section: 'code' | 'agents'): Locator =>
  page.locator(`[data-section="${section}"] .shell-panel-grip`);
const panel = (page: Page, section: 'code' | 'agents'): Locator =>
  page.locator(`[data-section="${section}"] .shell-panel`);

async function widthOf(page: Page, section: 'code' | 'agents'): Promise<number> {
  return Number(await grip(page, section).getAttribute('aria-valuenow'));
}

async function show(page: Page, section: 'Code' | 'Agents'): Promise<void> {
  const other = section === 'Code' ? 'agents' : 'code';
  await page.getByRole('tab', { name: section }).click();
  await expect(page.locator(`#section-${section.toLowerCase()}:not([hidden])`)).toBeAttached();
  // Settled only once the other section is really put away (it keeps its boxes: shell.css).
  await expect(page.locator(`#section-${other}[hidden]`)).toBeAttached();
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Closes the app and waits for its host to be gone, so nothing it runs (a git among them) is
 * cut off mid-write by what follows: a restart, or deleting its folders.
 */
async function closeApp(app: ElectronApplication | undefined): Promise<void> {
  if (app === undefined) return;
  const host = await hostPid(app).catch(() => undefined);
  await app.close().catch(() => undefined);
  if (host !== undefined) await expect.poll(() => isAlive(host), { timeout: 30_000 }).toBe(false);
}

/** Whether a folder is inside a git repository, as git itself finds one from there. */
function inRepository(folder: string): boolean {
  try {
    execFileSync('git', ['-C', folder, 'rev-parse', '--git-dir'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** This repository's branches named after the thread this test starts. */
function threadBranches(): string[] {
  const out = execFileSync(
    'git',
    ['-C', ROOT, 'for-each-ref', '--format=%(refname)', 'refs/heads/demo-summarize-these-notes*'],
    { encoding: 'utf8' },
  );
  return out.split('\n').filter((line) => line !== '');
}

/** Wide enough that a panel stands beside its content, not over it as a sheet. */
function roomy(app: ElectronApplication): Promise<void> {
  return app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1440, 900));
}

/** Moves a panel's divider by keyboard: each step is 16 px; the panel is after the divider. */
async function widen(page: Page, section: 'code' | 'agents', steps: number): Promise<void> {
  await grip(page, section).focus();
  const before = await widthOf(page, section);
  for (let step = 0; step < steps; step++) await page.keyboard.press('ArrowLeft');
  // Read only once every step has landed: on a busy machine the last ones come a frame later.
  let last = -1;
  await expect
    .poll(
      async () => {
        const now = await widthOf(page, section);
        const settled = now === last && now !== before;
        last = now;
        return settled;
      },
      { intervals: [250] },
    )
    .toBe(true);
}

test('each section keeps its own side panel, across trips and a restart', async () => {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(ROOT, '.tmp', 'panels-'));
  const dataDir = join(work, 'data');
  // The project is outside every repository: inside this one (the tree is a worktree of it), the
  // thread would get a worktree and a branch of the real repository.
  const box = mkdtempSync(join(tmpdir(), 'complot-panels-'));
  const notes = join(box, 'notes');
  mkdirSync(notes, { recursive: true });
  writeFileSync(join(notes, 'notes.txt'), 'Plain files, no repository.\n');
  expect(inRepository(notes), 'the project folder is in no repository').toBe(false);
  const branchesBefore = threadBranches();
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({ dataDir, settings: { 'workspace.section': 'code' } }));
    await roomy(app);

    let codeWidth = 0;
    await test.step('Code: a thread with its panel open at its least width', async () => {
      await (app as ElectronApplication).evaluate(({ dialog }, path) => {
        dialog.showOpenDialog = (async () => ({
          canceled: false,
          filePaths: [path],
        })) as typeof dialog.showOpenDialog;
      }, notes);
      await page
        .getByRole('navigation', { name: 'Threads' })
        .getByRole('button', { name: 'Add project' })
        .click();
      await page.locator('.code-main [role="textbox"]').click();
      await page.keyboard.type('Summarize these notes');
      await page.keyboard.press('Enter');
      await expect(page.getByText('That is all.')).toBeVisible({ timeout: 30_000 });
      // A plain folder: the thread works in it, with no worktree and no branch of any repository.
      await expect(page.getByRole('button', { name: /^Workspace:/ })).toHaveCount(0);
      expect(existsSync(join(dataDir, 'worktrees')), 'no worktree made for the thread').toBe(false);
      expect(threadBranches(), 'no branch made in this repository').toEqual(branchesBefore);
      await page
        .locator('[data-section="code"]')
        .getByRole('button', { name: 'Toggle side panel' })
        .click();
      await expect(panel(page, 'code')).toBeVisible();
      await grip(page, 'code').focus();
      await page.keyboard.press('Home');
      codeWidth = await widthOf(page, 'code');
      expect(codeWidth).toBe(340);
    });

    let agentsWidth = 0;
    await test.step('Agents: its panel open, wider', async () => {
      await show(page, 'Agents');
      await page.locator('[data-action="create-chief"]').click();
      await page.locator('[data-form="create-agent"] [data-action="create"]').click();
      await expect(page.locator('.ag-room')).toBeVisible();
      // A section of its own starts with its panel closed (one shared with Code would be open).
      const browser = page.locator('.ag-room [data-control="browser"]');
      if ((await browser.getAttribute('aria-pressed')) !== 'true') await browser.click();
      await expect(grip(page, 'agents')).toHaveCount(1);
      await widen(page, 'agents', 6);
      agentsWidth = await widthOf(page, 'agents');
      expect(agentsWidth).not.toBe(codeWidth);
    });

    await test.step('Code and back: each panel as its section left it', async () => {
      await show(page, 'Code');
      await expect(panel(page, 'code')).toBeVisible();
      expect(await widthOf(page, 'code')).toBe(codeWidth);
      await show(page, 'Agents');
      await expect(panel(page, 'agents')).toBeVisible();
      expect(await widthOf(page, 'agents')).toBe(agentsWidth);
    });

    await test.step('closed in Agents, it stays closed after Code, where it stays open', async () => {
      await page.locator('.ag-room [data-control="browser"]').click();
      await expect(panel(page, 'agents')).toHaveCount(0);
      await show(page, 'Code');
      await expect(panel(page, 'code')).toBeVisible();
      await show(page, 'Agents');
      await expect(panel(page, 'agents')).toHaveCount(0);
      // Open again, at the width it had.
      await page.locator('.ag-room [data-control="browser"]').click();
      await expect(panel(page, 'agents')).toBeVisible();
      expect(await widthOf(page, 'agents')).toBe(agentsWidth);
    });

    await test.step('the other way: Code changed, Agents untouched', async () => {
      await show(page, 'Code');
      await widen(page, 'code', 3);
      codeWidth = await widthOf(page, 'code');
      await show(page, 'Agents');
      expect(await widthOf(page, 'agents')).toBe(agentsWidth);
      await show(page, 'Code');
      expect(await widthOf(page, 'code')).toBe(codeWidth);
    });

    let codeTab = '';
    await test.step('each panel keeps its own tab in front', async () => {
      await show(page, 'Agents');
      await panel(page, 'agents').getByRole('tab', { name: 'Details' }).click();
      await expect(panel(page, 'agents').getByRole('tab', { name: 'Details' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await show(page, 'Code');
      codeTab = (
        (await panel(page, 'code').getByRole('tab', { selected: true }).first().textContent()) ?? ''
      ).trim();
      expect(codeTab).not.toBe('');
      expect(codeTab).not.toBe('Details');
      await show(page, 'Agents');
      await expect(panel(page, 'agents').getByRole('tab', { name: 'Details' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
    });

    await test.step('after a restart, each section as it was left', async () => {
      await show(page, 'Agents');
      await closeApp(app);
      ({ app, page } = await launchApp({ dataDir }));
      await roomy(app);
      await expect(page.locator('#section-agents:not([hidden])')).toBeAttached();
      await expect(panel(page, 'agents')).toBeVisible();
      expect(await widthOf(page, 'agents')).toBe(agentsWidth);
      await expect(panel(page, 'agents').getByRole('tab', { name: 'Details' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await show(page, 'Code');
      await expect(panel(page, 'code')).toBeVisible();
      expect(await widthOf(page, 'code')).toBe(codeWidth);
      await expect(panel(page, 'code').getByRole('tab', { selected: true }).first()).toHaveText(
        codeTab,
      );
    });
  } finally {
    // Deleted only once the app and its host are gone.
    await closeApp(app);
    removeDir(work);
    removeDir(box);
  }
  expect(threadBranches(), 'still no branch made in this repository').toEqual(branchesBefore);
});
