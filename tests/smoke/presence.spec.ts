import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { fillAgent, panelTab } from '../../scripts/lib/agent-moves.ts';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';
import { type StandIn, startStandIn } from '../../scripts/lib/standin-mail.ts';

/**
 * The chief of staff speaks first, in the real built app with the demo tool
 * and a stand-in mailbox on this machine: a new day brings its greeting, the
 * one thing it can do that day becomes a routine when accepted, a reply it
 * prepared reaches the mailbox only when the person edits it and presses
 * Send, and in Code a new greeting is one quiet line that leads to it. Time
 * moves through the scripted runs' own hook (`COMPLOT_TEST_PRESENCE`).
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const room = '.ag-room';

interface Probe {
  jump(shiftMs: number): Promise<{ decision: string; gatherMs: number }>;
}

/** How far the jumps moved the chief's clock from the computer's. */
let moved = 0;

/**
 * Time moves on and the person is active again: what the window would report on their return.
 * Resolves with what the chief decided.
 */
async function jump(page: Page, shiftMs: number): Promise<string> {
  moved += shiftMs;
  const { decision } = await page.evaluate(
    (ms) => (window as unknown as { __complotPresence: Probe }).__complotPresence.jump(ms),
    shiftMs,
  );
  return decision;
}

/**
 * The chief's day turns at four in the morning, so a jump of some hours means one thing at noon
 * and another near midnight. The chief is made on the computer's own day, whatever its hour (the
 * day it was made on is read on that clock); from the next one on the story starts at nine.
 */
const DAY_TURNS_AT_HOUR = 4;
const STORY_STARTS_AT_HOUR = 9;

/** Until this hour of the chief's next day, on its clock. */
function untilTomorrow(hour: number): number {
  const now = Date.now() + moved;
  const at = new Date(now - DAY_TURNS_AT_HOUR * HOUR);
  at.setDate(at.getDate() + 1);
  at.setHours(hour, 0, 0, 0);
  return at.getTime() - now;
}

async function idle(page: Page): Promise<void> {
  // A turn just asked for may not have started yet: give it the moment to.
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 5_000 }).catch(() => undefined);
  await expect(page.locator(`${room}[data-busy]`)).toHaveCount(0, { timeout: 90_000 });
}

async function send(page: Page, text: string): Promise<void> {
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
}

const call = (tool: string, args: unknown): string => `call ${tool} ${JSON.stringify(args)}`;

test('the chief greets a new day, its offer becomes a routine, a reply is sent only on Send, and Code leads to it', async () => {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(ROOT, '.tmp', 'presence-'));
  const signIns = join(work, 'sign-ins.txt');
  const opened = (): string[] => {
    try {
      return readFileSync(signIns, 'utf8')
        .split('\n')
        .filter((line) => line !== '');
    } catch {
      return [];
    }
  };
  let mail: StandIn | undefined;
  let app: ElectronApplication | undefined;
  try {
    mail = await startStandIn({
      name: 'Fastmail stand-in',
      seed: [
        {
          from: 'ada@example.com',
          subject: 'Lunch on Friday',
          body: 'Are we still on for Friday at noon?',
        },
      ],
    });
    const launched = await launchApp({
      dataDir: join(work, 'data'),
      env: {
        COMPLOT_TEST_PRESENCE: '1',
        COMPLOT_TEST_SIGNIN_FILE: signIns,
        COMPLOT_TEST_APP_ADDRESSES: JSON.stringify({ fastmail: mail.url }),
      },
      settings: { 'workspace.section': 'agents' },
    });
    app = launched.app;
    const page = launched.page;
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const greetings = page.locator(`${room} .ab-agent[data-greeting]`);
    const tip = page.locator(`${room} [data-card="tip"]`);

    await test.step('a chief made today said its hello: no second greeting the same day', async () => {
      await page.locator('[data-action="create-chief"]').click();
      await page.locator('[data-form="create-agent"] [data-action="create"]').click();
      await expect(page.locator('.ch-tile[data-chief]')).toHaveCount(1);
      await idle(page);
      // Back after some hours of the same day; in its last ones, after what is left of it.
      const away = Math.min(3 * HOUR, untilTomorrow(DAY_TURNS_AT_HOUR) - 60_000);
      expect(await jump(page, away)).toBe(away < 2 * HOUR ? 'quiet:notAway' : 'quiet:nothingNew');
      await expect(greetings).toHaveCount(0);
    });

    await test.step('a new day brings the greeting, as the chief newest message', async () => {
      expect(await jump(page, untilTomorrow(STORY_STARTS_AT_HOUR))).toBe('greet:first');
      await expect(greetings).toHaveCount(1, { timeout: 60_000 });
      const first = greetings.first();
      await expect(first).toHaveAttribute('data-greeting', 'first');
      await expect(first.locator('.pr-greeting')).toContainText('Nothing new needs you');
      // Nothing gathered: two lines, no list.
      await expect(first.locator('.pr-items')).toHaveCount(0);
      await expect(first.locator('.pr-face')).toHaveCount(1);
      // The app's request to greet is not a message of the person's.
      await expect(page.locator(`${room} .th-user`, { hasText: 'Greet the person' })).toHaveCount(
        0,
      );
      await idle(page);
      // One thing it can do, under it.
      await expect(tip).toHaveCount(1);
      await expect(tip).toContainText('A briefing every morning');
      await expect(tip.locator('.pr-mark')).toHaveCount(4);
      await expect(tip.locator('.pr-mark[data-current]')).toHaveCount(1);
    });

    await test.step('the offer accepted becomes a routine', async () => {
      await tip.locator('[data-action="accept"]').click();
      await expect(tip).toHaveAttribute('data-state', 'accepted');
      await expect(tip).toContainText('Scheduled');
      await expect(tip.locator('[data-action]')).toHaveCount(0);
      await panelTab(page, 'details');
      const routines = page.locator('[data-section="routines"] .ag-routine[data-briefing]');
      await expect(routines).toHaveCount(1);
      await expect(routines).toContainText('Daily briefing');
      // The setting it follows sits in the same details.
      const team = page.locator('[data-section="speaks"]');
      await expect(team.getByRole('radio', { name: 'When I come back' })).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await expect(
        team.getByRole('switch', { name: 'One thing it can do, each day' }),
      ).toBeChecked();
      await panelTab(page, 'details');
    });

    await test.step('a mailbox is connected and switched on for the chief', async () => {
      await page.evaluate(`window.location.hash = '#/settings/apps'`);
      const dialog = page.getByRole('dialog', { name: 'Settings' });
      await dialog.locator('.ag-cell[data-service="fastmail"]').click();
      const entry = dialog.locator('.ag-page[data-service="fastmail"]');
      const seen = opened().length;
      await entry.locator('[data-action="connect"]').click();
      await expect.poll(() => opened().length, { timeout: 15_000 }).toBeGreaterThan(seen);
      await fetch(await (mail as StandIn).approve(opened().at(-1) as string));
      const held = entry.locator('[data-held="Fastmail"]');
      await expect(held).toHaveAttribute('data-state', 'connected', { timeout: 15_000 });
      await entry.locator('[data-block="who"] .ui-collapse-trigger').click();
      await entry.getByRole('switch', { name: 'Vera' }).click();
      await expect(entry.getByRole('switch', { name: 'Vera' })).toBeChecked();
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await panelTab(page, 'details');
      const apps = page
        .locator('[data-section="tools"]')
        .getByRole('switch', { name: 'Connected apps' });
      if (!(await apps.isChecked())) await apps.click();
      await expect(apps).toBeChecked();
      await panelTab(page, 'details');
    });

    await test.step('a question is answered on its own card, on purpose, and only then is it the person’s', async () => {
      await send(
        page,
        call('complot-person.ask', {
          question: 'Ada asks whether lunch on Friday at noon still stands. Does it?',
          options: ['Yes', 'No'],
        }),
      );
      const ask = page.locator(`${room} .th-request[data-type="question"]:not(.pr-card)`);
      await expect(ask).toBeVisible({ timeout: 60_000 });
      // It came while the person was in the message field: the focus stayed there.
      await expect(page.locator(`${room} .composer-editor`)).toBeFocused();
      const yes = ask.getByRole('radio', { name: 'Yes', exact: true });
      const no = ask.getByRole('radio', { name: 'No', exact: true });
      // Keys pressed off the card answer nothing: here the conversation has the focus.
      await page.locator(`${room} .th-scroll`).focus();
      await page.keyboard.press('1');
      await page.keyboard.press('Enter');
      await expect(yes).toHaveAttribute('aria-checked', 'false');
      // Typing in the message field keeps its keys there, and the focus stays with it.
      const editor = page.locator(`${room} .composer-editor`);
      await editor.click();
      await page.keyboard.type('2');
      await expect(no).toHaveAttribute('aria-checked', 'false');
      await expect(editor).toBeFocused();
      await page.keyboard.press('Backspace');
      // Esc on the card is no answer: the question stays open.
      await yes.focus();
      await page.keyboard.press('Escape');
      await expect(ask).toBeVisible();
      await expect(yes).toHaveAttribute('aria-checked', 'false');
      // The person answers: a press of Yes, then of Send answer.
      await yes.click();
      await ask.getByRole('button', { name: 'Send answer' }).click();
      await expect(ask).toHaveCount(0, { timeout: 30_000 });
      await idle(page);
      // The host keeps one line for it: how it arrived and who gave it, never its words.
      const audits = readFileSync(join(work, 'data', 'logs', 'host.log'), 'utf8')
        .split('\n')
        .filter((line) => line.includes('"request answered"'))
        .map((line) => (JSON.parse(line) as { fields: Record<string, unknown> }).fields);
      expect(audits.at(-1)).toMatchObject({
        kind: 'question',
        choice: 'answer:o0',
        typed: null,
        via: 'press',
        by: 'person',
      });
    });

    await test.step('a reply it prepared is sent only on the press, edited, through the app', async () => {
      // It states the person's answer, and says so under the text.
      await send(
        page,
        call('complot-replies.prepare_reply', {
          app: 'Fastmail',
          to: 'ada@example.com',
          subject: 'Re: Lunch on Friday',
          body: 'Yes, Friday at noon still stands.',
          about: 'Ada asked about lunch on Friday',
          source: 'answer',
        }),
      );
      const card = page.locator(`${room} [data-card="draft"]`);
      await expect(card).toHaveCount(1, { timeout: 60_000 });
      await idle(page);
      await expect(card).toHaveAttribute('data-state', 'ready');
      await expect(card).toContainText('Reply to ada@example.com');
      await expect(card).toContainText('Yes, Friday at noon still stands.');
      await expect(card.locator('[data-field="source"]')).toHaveText('From your answer');
      // Prepared is not sent: nothing reached the mailbox.
      expect((mail as StandIn).sent).toHaveLength(0);
      await card.locator('[data-action="edit"]').click();
      await card
        .locator('[data-edit="body"]')
        .fill('Yes, Friday at noon still stands. See you there.');
      await card.locator('[data-action="save"]').click();
      await expect(card).toContainText('See you there.');
      expect((mail as StandIn).sent).toHaveLength(0);
      await card.locator('[data-action="send"]').click();
      await expect(card).toHaveAttribute('data-state', 'sent', { timeout: 30_000 });
      await expect(card).toContainText('through Fastmail');
      await expect(card.locator('[data-action]')).toHaveCount(0);
      expect((mail as StandIn).sent).toEqual([
        {
          to: 'ada@example.com',
          subject: 'Re: Lunch on Friday',
          body: 'Yes, Friday at noon still stands. See you there.',
        },
      ]);
    });

    await test.step('in Code, a new greeting is one quiet line that opens the conversation at it', async () => {
      // Something new while the person is away: a second reply waits for them.
      await send(
        page,
        call('complot-replies.prepare_reply', {
          app: 'Fastmail',
          to: 'ben@example.com',
          subject: 'Re: Invoice',
          body: 'Thanks for letting me know, Ben.',
        }),
      );
      await expect(page.locator(`${room} [data-card="draft"]`)).toHaveCount(2, { timeout: 60_000 });
      await idle(page);
      await page.getByRole('tab', { name: 'Code' }).click();
      await expect(page.locator('#section-code:not([hidden])')).toBeAttached();
      await jump(page, 3 * HOUR);
      // The return says how long the person was away.
      const line = page.locator('.ui-toast', { hasText: 'Welcome back after 3 hours' });
      await expect(line).toHaveCount(1, { timeout: 60_000 });
      await expect(line.locator('.ui-toast-about')).toHaveText('Vera');
      await line.getByRole('button', { name: 'Open' }).click();
      await expect(page.locator('.ag-head-name .ch-mark')).toBeVisible();
      const back = page.locator(`${room} .ab-agent[data-greeting="back"]`);
      await expect(back).toHaveCount(1);
      await expect(back).toBeInViewport();
      // It names the reply that waits, one click from the card.
      const item = back.locator('.pr-item[data-kind="draft"]');
      await expect(item).toHaveCount(1);
      await expect(item).toContainText('Reply to ben@example.com');
      // Still only the press sends.
      expect((mail as StandIn).sent).toHaveLength(1);
    });

    await test.step('a routine another agent suggested comes under the next greeting, and Set it up makes it', async () => {
      await page.locator('[data-action="new-agent"]').first().click();
      const form = page.locator('[data-form="create-agent"]');
      await fillAgent(form, { name: 'Writer' });
      await form.locator('[data-action="create"]').click();
      await expect(page.locator('.ag-head-name')).toHaveText('Writer');
      await idle(page);
      await send(
        page,
        call('complot-routines.suggest_routine', {
          name: 'Nightly export',
          prompt: 'Check that last night’s export arrived and say what is missing.',
          schedule: { kind: 'daily', time: '07:00' },
        }),
      );
      const own = page.locator(`${room} [data-proposal]`);
      await expect(own).toHaveAttribute('data-state', 'open', { timeout: 60_000 });
      await idle(page);
      await page.locator('.ch-tile-hit').click();
      await expect(page.locator('.ag-head-name .ch-mark')).toBeVisible();
      expect(await jump(page, DAY)).toBe('greet:first');
      const offer = page.locator(`${room} [data-card="offer"]`);
      await expect(offer).toHaveCount(1, { timeout: 60_000 });
      await expect(offer).toContainText('Nightly export');
      await expect(offer).toContainText('Every day at 7:00 am · Suggested by Writer');
      await offer.locator('[data-action="accept"]').click();
      await expect(offer).toHaveAttribute('data-state', 'accepted');
      await expect(offer).toContainText('Set up');
      await expect(offer.locator('[data-action]')).toHaveCount(0);
      // The suggestion itself was accepted: its own card says so, and the routine is Writer's.
      await page.locator('.ag-row', { hasText: 'Writer' }).locator('.ag-row-hit').click();
      await expect(page.locator(`${room} [data-proposal]`)).toHaveAttribute(
        'data-state',
        'accepted',
      );
      await panelTab(page, 'details');
      await expect(page.locator('[data-section="routines"] .ag-routine')).toContainText(
        'Nightly export',
      );
      await panelTab(page, 'details');
    });

    expect(errors).toEqual([]);
  } finally {
    // An agent may still be at work: leave without the "agents are working" question.
    await app?.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
    await app?.close().catch(() => undefined);
    await mail?.close();
    removeDir(work);
  }
});
