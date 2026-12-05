import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';

/**
 * The chief of staff in the real built app, with the demo tool: the first run
 * leads with it, it is made from the dialog and stands in the title bar of
 * both sections, hands a task to a specialist (an event on both sides that
 * opens the other), offers an agent the person accepts, and answers in a room
 * where a mention wakes the member it names. Every wait is for something the
 * interface shows.
 */

const room = '.ag-room';

async function send(page: Page, text: string): Promise<void> {
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
}

/** The conversation shown is neither working nor waiting. */
async function idle(page: Page): Promise<void> {
  await expect(page.locator(`${room}[data-busy]`)).toHaveCount(0, { timeout: 90_000 });
}

const call = (tool: string, args: unknown): string => `call ${tool} ${JSON.stringify(args)}`;

/**
 * Removes the run's folder once the app has let go of it. The app is told to
 * leave at once, and on a busy machine its processes hold their files a moment
 * longer than one removal waits; a folder that is still held after twenty
 * seconds is a real failure and stays one.
 */
async function removeWhenFree(dir: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      removeDir(dir);
      return;
    } catch (error) {
      if (attempt >= 20) throw error;
      await new Promise((done) => setTimeout(done, 1000));
    }
  }
}

test('a chief of staff is made, hands a task over, offers an agent and answers in a room', async () => {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(ROOT, '.tmp', 'chief-'));
  let app: ElectronApplication | undefined;
  try {
    const launched = await launchApp({
      dataDir: join(work, 'data'),
      settings: { 'workspace.section': 'agents' },
    });
    app = launched.app;
    const page = launched.page;
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const presence = page.locator('.shell-titlebar [data-presence]');
    const tile = page.locator('.ch-tile[data-chief]');

    await test.step('the first run leads with the chief, and nobody leads until one is made', async () => {
      await expect(page.locator('[data-meet]')).toContainText('Meet your chief of staff');
      await expect(page.locator('.ag-starts[data-ready] .ag-start')).toHaveCount(3);
      await expect(presence).toHaveCount(0);
      await expect(tile).toHaveCount(0);
    });

    await test.step('the chief is made from the dialog and takes the top of the roster', async () => {
      await page.locator('[data-action="create-chief"]').click();
      const form = page.locator('[data-form="create-agent"]');
      await expect(form.getByLabel('Name')).toHaveValue('Vera');
      // The app's template writes its role and instructions: the dialog does not ask for them.
      await expect(form.getByLabel('Role')).toHaveCount(0);
      await form.locator('[data-action="create"]').click();
      await expect(tile).toHaveCount(1);
      await expect(tile).toContainText('Chief of staff');
      await expect(page.locator('.ag-head-name .ch-mark')).toHaveCount(1);
      await expect(page.locator(`${room} [data-placeholder]`)).toHaveAttribute(
        'data-placeholder',
        'Hand anything to Vera',
      );
      await idle(page);
      // It is not a row among the others.
      await expect(page.locator('.ag-row[data-agent]')).toHaveCount(0);
    });

    await test.step('its character stands in the title bar of both sections and opens its conversation', async () => {
      await expect(presence).toHaveCount(1);
      await page.getByRole('tab', { name: 'Code' }).click();
      await expect(page.locator('[data-section="code"]')).toBeVisible();
      await expect(presence).toHaveCount(1);
      await presence.click();
      await expect(page.locator('.ag-head-name .ch-mark')).toBeVisible();
    });

    await test.step('a specialist joins below it', async () => {
      await page.locator('[data-action="new-agent"]').click();
      const form = page.locator('[data-form="create-agent"]');
      await form.getByLabel('Name').fill('Research');
      await form.getByLabel('Role').fill('Finds and checks sources');
      await form.getByLabel('What should it do?').fill('Find sources. Be brief.');
      await form.locator('[data-action="create"]').click();
      await expect(page.locator('.ag-head-name')).toContainText('Research');
      await idle(page);
      await expect(page.locator('.ag-row[data-agent]')).toHaveCount(1);
    });

    await test.step('the chief hands a task over: an event on both sides, each opening the other', async () => {
      await page.locator('.ch-tile-hit').click();
      await expect(page.locator('.ag-head-name .ch-mark')).toBeVisible();
      await send(
        page,
        call('complot-agents.assign', { agent: 'Research', task: 'Find the sources' }),
      );
      const sent = page.locator(`${room} [data-delegation][data-side="from"]`);
      await expect(sent).toHaveAttribute('data-state', 'replied', { timeout: 90_000 });
      await expect(sent).toContainText('Asked Research');
      await expect(sent).toContainText('Find the sources');
      await idle(page);
      // No identifier of the tool or of the task reaches the step's row.
      await expect(page.locator(`${room} .th-col`)).toContainText('Handed a task to');
      await sent.locator('.ch-deleg-chip').click();
      await expect(page.locator('.ag-head-name')).toContainText('Research');
      const taken = page.locator(`${room} [data-delegation][data-side="to"]`);
      await expect(taken).toContainText('Vera asked');
      await taken.locator('.ch-deleg-chip').click();
      await expect(page.locator('.ag-head-name .ch-mark')).toBeVisible();
    });

    await test.step('it offers an agent as a card, and accepting makes it', async () => {
      await send(
        page,
        call('complot-agents.propose_agent', {
          name: 'Editor',
          role: 'Tightens every draft',
          instructions: 'Edit for clarity.',
        }),
      );
      const card = page.locator(`${room} [data-proposal][data-kind="agent"]`);
      await expect(card).toHaveAttribute('data-state', 'open', { timeout: 60_000 });
      await idle(page);
      // An open offer waits for the person: the tile and the title bar say so.
      await expect(tile.locator('[data-team]')).toContainText('1 needs you');
      await expect(presence).toHaveAttribute('data-needs', '');
      await tile.locator('[data-action="attention"]').click();
      await expect(page.locator('[data-list="attention"] .ch-jump')).toHaveCount(1);
      await page.keyboard.press('Escape');
      await card.locator('[data-action="accept"]').click();
      await expect(card).toHaveAttribute('data-state', 'accepted');
      await expect(page.locator('.ag-row[data-agent]')).toHaveCount(2);
      await expect(page.locator('.ag-roster')).toContainText('Editor');
      await expect(tile.locator('[data-team]')).toContainText('All quiet');
    });

    await test.step('a room: the host answers, and a mention wakes the member it names', async () => {
      await page.locator('[data-action="new-room"]').click();
      const form = page.locator('[data-form="room"]');
      await form.getByLabel('Name').fill('Launch');
      await form.locator('[data-action="save-room"]').click();
      const view = page.locator('.rm-room');
      await expect(view).toHaveCount(1);
      await expect(page.locator('.rm-row[data-room]')).toContainText('Launch');
      const post = async (text: string): Promise<void> => {
        await view.locator('.composer-editor').click();
        await page.keyboard.insertText(text);
        await page.keyboard.press('Enter');
      };
      await post('Where does the note stand?');
      // Written normally, the host decides who answers: the chief does.
      const said = view.locator('.rm-said[data-message]');
      await expect(said).toHaveCount(1, { timeout: 90_000 });
      await expect(said.first().locator('.rm-author')).toContainText('Vera');
      await expect(view).not.toHaveAttribute('data-busy', /.*/, { timeout: 90_000 });
      await post('@Research one line on the sources');
      await expect(view.locator('.rm-mention')).toContainText('@Research');
      await expect(said).toHaveCount(2, { timeout: 90_000 });
      await expect(said.nth(1).locator('.rm-author')).toContainText('Research');
    });

    expect(errors).toEqual([]);
  } finally {
    // An agent may still be at work: leave without the "agents are working" question.
    await app?.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
    await app?.close().catch(() => undefined);
    await removeWhenFree(work);
  }
});
