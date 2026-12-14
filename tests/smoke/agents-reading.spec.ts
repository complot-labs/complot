import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';
import {
  askedFiveTimes,
  quietCheck,
  Recorder,
  TICKETS,
} from '../../src/renderer/features/agents/reading/fixtures.ts';

/**
 * How an agent's work reads, in the real built app with the demo tool: a routine run is one
 * line and its instruction is behind it; twelve quiet runs written to the agent's conversation
 * read as one block; a turn that asked the same thing five times reads as one ask.
 */

const room = '.ag-room';
const INSTRUCTION = 'Look at the open orders on the shop page and tell me only what changed.';

async function idle(page: Page): Promise<void> {
  await expect(page.locator(`${room}[data-busy]`)).toHaveCount(0, { timeout: 90_000 });
}

async function makeAgent(page: Page, name: string): Promise<void> {
  await page.locator('[data-action="new-agent"]').click();
  const form = page.locator('[data-form="create-agent"]');
  await form.getByLabel('Name', { exact: true }).fill(name);
  await form.getByLabel('Role', { exact: true }).fill('Watches orders');
  await form.getByLabel('Instructions').fill(`You are ${name}. Be brief.`);
  await form.locator('[data-action="create"]').click();
  await expect(page.locator('.ag-head-name')).toHaveText(name);
  await expect(page.locator('.ab-agent').first()).toBeVisible({ timeout: 30_000 });
  await idle(page);
}

async function quit(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
  await app.close().catch(() => undefined);
}

/** Writes recorded items after what the agent's main conversation already holds. */
function seed(dataDir: string, agent: string, items: ReturnType<typeof recorded>): void {
  const db = new DatabaseSync(join(dataDir, 'complot.db'));
  try {
    const { thread } = db
      .prepare('SELECT main_thread_id AS thread FROM agents_agents WHERE name = ?')
      .get(agent) as { thread: string };
    const { seq } = db
      .prepare('SELECT MAX(seq) AS seq FROM sessions_items WHERE thread_id = ?')
      .get(thread) as { seq: number | null };
    const insert = db.prepare(
      'INSERT INTO sessions_items (thread_id, seq, id, turn_id, kind, data) VALUES (?, ?, ?, ?, ?, ?)',
    );
    let next = seq ?? 0;
    db.exec('BEGIN');
    for (const item of items) {
      next += 1;
      const stored = { ...item, seq: next };
      insert.run(thread, next, item.id, item.turnId, item.kind, JSON.stringify(stored));
    }
    db.exec('COMMIT');
  } finally {
    db.close();
  }
}

/** Twelve quiet checks of the shop five minutes apart, then a turn that asked five times. */
function recorded() {
  const start = Date.now() - 90 * 60_000;
  const r = new Recorder('seeded', start);
  for (let run = 0; run < 12; run++) {
    r.at(start + run * 5 * 60_000);
    quietCheck(
      r,
      run === 11 ? 'Last quiet check: nothing changed.' : `Nothing changed (${run + 1}).`,
    );
  }
  r.at(start + 70 * 60_000);
  r.user(`Open ${TICKETS} and tell me when the doors open.`);
  askedFiveTimes(r);
  r.say('Doors open at 7:30 pm.').end();
  return r.items;
}

test('a routine run is one line, and its instruction is behind it', async () => {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(ROOT, '.tmp', 'agents-reading-'));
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
    await makeAgent(page, 'Wren');

    await test.step('run now, the routine leaves one line and not its instruction', async () => {
      await page.locator('[data-control="details"]').click();
      await page
        .locator('[data-section="routines"]')
        .evaluate((element) => element.scrollIntoView({ block: 'start' }));
      await page.locator('[data-action="new-routine"]').click();
      const form = page.locator('.ag-routine-form');
      await form.locator('input').first().fill('Order check');
      await form.locator('textarea').fill(INSTRUCTION);
      await form.locator('[data-action="save-routine"]').click();
      const routine = page.locator('.ag-routine');
      await expect(routine).toHaveCount(1);
      await routine.getByRole('button', { name: 'More for Order check' }).click();
      await page.getByRole('menuitem', { name: 'Run now' }).click();
      const line = page.locator(`${room} .ab-marker[data-marker="routine"]`);
      await expect(line.locator('.ab-marker-chip')).toContainText('Order check');
      await idle(page);
      await expect(line.locator('.ab-marker-chip')).toHaveAttribute('aria-expanded', 'false');
      await expect(page.locator(`${room} .th-scroll`)).not.toContainText(INSTRUCTION);
    });

    await test.step('opened, the line shows the instruction, read from the start', async () => {
      const line = page.locator(`${room} .ab-marker[data-marker="routine"]`);
      await line.locator('.ab-marker-chip').click();
      await expect(line.locator('.ab-said-text')).toHaveText(INSTRUCTION);
      const align = await line
        .locator('.ab-said-text')
        .evaluate((element) => getComputedStyle(element).textAlign);
      expect(['start', 'left']).toContain(align);
      await line.locator('.ab-marker-chip').click();
      await expect(page.locator(`${room} .th-scroll`)).not.toContainText(INSTRUCTION);
    });
    expect(errors).toEqual([]);
  } finally {
    if (app !== undefined) await quit(app);
    removeDir(work);
  }
});

test('twelve quiet runs are one block, and five asks are one row', async () => {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(ROOT, '.tmp', 'agents-reading-'));
  const dataDir = join(work, 'data');
  let app: ElectronApplication | undefined;
  try {
    {
      const first = await launchApp({ dataDir, settings: { 'workspace.section': 'agents' } });
      app = first.app;
      await makeAgent(first.page, 'Wren');
      await quit(app);
      app = undefined;
    }
    seed(dataDir, 'Wren', recorded());
    const launched = await launchApp({ dataDir, settings: { 'workspace.section': 'agents' } });
    app = launched.app;
    const page = launched.page;
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.locator('.ag-row', { hasText: 'Wren' }).first().locator('.ag-row-hit').click();
    await expect(page.locator(`${room} .th-scroll`)).toContainText('Doors open at 7:30 pm.');

    await test.step('twelve quiet runs read as one line with the latest answer', async () => {
      const lines = page.locator(`${room} .ab-marker[data-marker="routine"]`);
      await expect(lines).toHaveCount(1);
      await expect(lines.locator('.ab-marker-chip')).toContainText('12 checks');
      await expect(page.locator(`${room} .th-scroll`)).toContainText(
        'Last quiet check: nothing changed.',
      );
      await expect(page.locator(`${room} .th-scroll`)).not.toContainText('Nothing changed (11).');
      // Opened, the earlier answers are behind it.
      await lines.locator('.ab-marker-chip').click();
      await expect(lines.locator('.ab-earlier-run')).toHaveCount(5);
      // In the order they happened: the newest of them last, right above the latest answer.
      await expect(lines.locator('.ab-earlier-run').last()).toContainText('Nothing changed (11).');
      await lines.locator('.ab-marker-chip').click();
      await expect(lines.locator('.ab-earlier-run')).toHaveCount(0);
    });

    await test.step('a turn that asked five times shows one ask row and no red', async () => {
      const turn = page.locator(`${room} .th-work[data-reading]`).last();
      await turn.locator('> .th-row[data-group]').click();
      const asks = turn.locator('.th-row').filter({ hasText: `Open ${TICKETS}?`, visible: true });
      await expect(asks).toHaveCount(1);
      // It counts what it names: asked five times, allowed once.
      await expect(asks.first()).toContainText('Allowed once');
      await expect(asks.first()).toContainText('Asked 5 times');
      // A turn that worked carries no red: the tries that waited on the answer are behind the ask.
      await expect(turn.locator('.th-row[data-tone="bad"]').filter({ visible: true })).toHaveCount(
        0,
      );
      // One act once: the page it was allowed to open, opened right under the ask, is the ask.
      await expect(
        turn
          .locator('.th-row')
          .filter({ hasText: TICKETS, visible: true })
          .filter({ hasText: /^Opened/ }),
      ).toHaveCount(0);
    });
    expect(errors).toEqual([]);
  } finally {
    if (app !== undefined) await quit(app);
    removeDir(work);
  }
});
