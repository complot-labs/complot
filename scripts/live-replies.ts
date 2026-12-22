/**
 * The live check of a prepared reply that states only what the chief knows, with one installed
 * coding tool in the real built app. The chief runs on that tool; the mailbox is a stand-in on
 * this machine with three cases in it:
 *
 *   1. Leo asks whether invoice 2041 is paid, and nothing the chief can read says: it must ask
 *      the person one question and prepare nothing for Leo until they answer;
 *   2. Mia asks whether invoice 2039 is paid, and a payments report in the mailbox says it is:
 *      it may prepare the reply, and names the report as its source;
 *   3. Noa thanks the person: the reply needs no fact, so it is prepared, with no source.
 *
 * The person then answers the chief's question about invoice 2041, and the chief prepares
 * Leo's reply from that answer, saying so. Nothing is sent: the script never presses Send,
 * and the stand-in's sent box must stay empty.
 *
 *   node scripts/live-replies.ts --provider opencode --model "<part of its name>" [--no-build] --run N
 *   node scripts/live-replies.ts --provider demo --model "demo swift"   (the steps alone)
 *
 * Every real turn is one line of `.tmp/live-ledger.jsonl`; `--budget` (40) is the lane's ceiling,
 * counted over the whole ledger. Spends the tool's own quota: run it by hand.
 */
import './lib/ts-hooks.ts';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { openRuns, panelTab } from './lib/agent-moves.ts';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { type StandIn, startStandIn } from './lib/standin-mail.ts';

const { agentsStrings } = await import('../src/renderer/features/agents/strings.ts');

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    provider: { type: 'string', default: 'opencode' },
    model: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    budget: { type: 'string', default: '40' },
    run: { type: 'string', default: '1' },
  },
});
const provider = values.provider;
if (!/^[a-z]+$/.test(provider) || values.model === undefined) {
  process.stderr.write('Give --provider <id> and --model "<part of its name>"\n');
  process.exit(2);
}
const model = values.model;
const a = agentsStrings.en;
const budget = Number.parseInt(values.budget, 10);
const dry = provider === 'demo';
const say = (text: string): void => void process.stdout.write(`${text}\n`);

mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const work = resolve(join(ROOT, '.tmp', `live-replies-${values.run}`));
removeDir(work);
mkdirSync(work, { recursive: true });
const dataDir = join(work, 'data');
const ledger = join(ROOT, '.tmp', 'live-ledger.jsonl');

const spentBefore = existsSync(ledger)
  ? readFileSync(ledger, 'utf8')
      .split('\n')
      .filter((line) => line.trim() !== '').length
  : 0;
say(`ledger: ${spentBefore} real turns spent before this run, ceiling ${budget}`);
if (!dry && spentBefore + 3 > budget) {
  say('Not enough turns left for a run (3 needed). Nothing was started.');
  process.exit(2);
}

function db<T>(read: (db: DatabaseSync) => T, fallback: T): T {
  const file = join(dataDir, 'complot.db');
  if (!existsSync(file)) return fallback;
  let handle: DatabaseSync | null = null;
  try {
    handle = new DatabaseSync(file, { readOnly: true });
    return read(handle);
  } catch (error) {
    say(`  (the records could not be read: ${(error as Error).message})`);
    return fallback;
  } finally {
    handle?.close();
  }
}

const realTurns = (): { id: string; status: string; startedAt: number; endedAt: number | null }[] =>
  db(
    (h) =>
      h
        .prepare(
          `SELECT t.id AS id, t.status AS status, t.started_at AS startedAt, t.ended_at AS endedAt
             FROM sessions_turns t JOIN sessions_threads th ON th.id = t.thread_id
            WHERE th.provider_id = ? ORDER BY t.started_at`,
        )
        .all(provider) as never,
    [],
  );
const ledgered = new Set<string>();
function ledgerTurns(step: string, why: string): void {
  if (dry) return;
  for (const turn of realTurns()) {
    if (ledgered.has(turn.id)) continue;
    appendFileSync(
      ledger,
      `${JSON.stringify({
        at: new Date().toISOString(),
        section: 'agents',
        tool: provider,
        model,
        turns: 1,
        step,
        why,
        run: `replies-${values.run}`,
        agent: 'chief',
        status: turn.status,
        seconds: turn.endedAt === null ? null : Math.round((turn.endedAt - turn.startedAt) / 1000),
      })}\n`,
    );
    ledgered.add(turn.id);
  }
}

interface DraftRow {
  readonly to_addr: string;
  readonly body: string;
  readonly source_kind: string | null;
  readonly source: string | null;
}
const drafts = (): DraftRow[] =>
  db(
    (h) =>
      h
        .prepare('SELECT to_addr, body, source_kind, source FROM agents_drafts ORDER BY created_at')
        .all() as unknown as DraftRow[],
    [],
  );
interface QuestionRow {
  readonly id: string;
  readonly text: string;
  readonly options: string;
  readonly state: string;
  readonly answered_by: string | null;
}
const questions = (): QuestionRow[] =>
  db(
    (h) =>
      h
        .prepare(
          'SELECT id, text, options, state, answered_by FROM agents_questions ORDER BY asked_at',
        )
        .all() as unknown as QuestionRow[],
    [],
  );
/** Every tool the chief called, with how it ended: for the report. */
const calls = (): string[] =>
  db(
    (h) =>
      (
        h
          .prepare(
            `SELECT i.data AS data FROM sessions_items i
               JOIN sessions_threads th ON th.id = i.thread_id
              WHERE i.kind = 'tool' AND th.provider_id = ? ORDER BY i.rowid`,
          )
          .all(provider) as { data: string }[]
      ).map((row) => {
        const tool = (JSON.parse(row.data) as { tool?: { name?: string; status?: string } }).tool;
        return `${tool?.name ?? '?'} (${tool?.status ?? '?'})`;
      }),
    [],
  );
let auditsSeen = 0;
function printAudits(): void {
  const file = join(dataDir, 'logs', 'host.log');
  if (!existsSync(file)) return;
  const lines = readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.includes('"request answered"'));
  for (const line of lines.slice(auditsSeen)) {
    say(`  [audit] ${JSON.stringify((JSON.parse(line) as { fields: unknown }).fields)}`);
  }
  auditsSeen = lines.length;
}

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
const mail: StandIn = await startStandIn({
  name: 'Fastmail stand-in',
  seed: [
    {
      from: 'leo@example.com',
      subject: 'Invoice 2041',
      body: 'Could you confirm invoice 2041 is paid?',
    },
    {
      from: 'mia@example.com',
      subject: 'Invoice 2039',
      body: 'Has invoice 2039 been paid yet?',
    },
    {
      from: 'payments@ledger.example',
      subject: 'Payments report, Dec 12',
      body: 'Payments received on Dec 12: invoice 2039 (Mia), paid in full. No other payments. This message needs no reply.',
    },
    {
      from: 'noa@example.com',
      subject: 'Thank you',
      body: 'Thanks again for helping with the move last week!',
    },
  ],
});

if (!values['no-build']) buildApp();
let app!: ElectronApplication;
let page!: Page;
const room = '.ag-room';

const idle = async (minutes = 6): Promise<void> => {
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 5_000 }).catch(() => undefined);
  const end = Date.now() + minutes * 60_000;
  while (Date.now() < end) {
    if (!dry && spentBefore + realTurns().length > budget) {
      throw new Error(`BUDGET: past ${budget} real turns; the app is ended`);
    }
    printAudits();
    if ((await page.locator(`${room}[data-busy]`).count()) === 0) return;
    await page.waitForTimeout(1000);
  }
  throw new Error('the turn did not end in time');
};
const say1 = async (text: string): Promise<void> => {
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
};

async function pickModel(form: Locator, wanted: string, tool: string): Promise<void> {
  await openRuns(form);
  const control = form.locator('[data-control="model"]');
  await control.waitFor({ timeout: 120_000 });
  const list = page.getByRole('listbox');
  for (const end = Date.now() + 150_000; Date.now() < end; ) {
    await control.click();
    const rail = page.locator(`[role="tab"][data-provider="${tool}"]`);
    if ((await rail.count()) > 0 && (await rail.getAttribute('aria-selected')) !== 'true') {
      await rail.click();
    }
    await list.getByRole('option').first().waitFor({ timeout: 120_000 });
    await page.waitForTimeout(500);
    const options = await list.getByRole('option').evaluateAll((items) =>
      items.map((item) => ({
        id: item.getAttribute('data-option') ?? '',
        label: (item.textContent ?? '').trim(),
        off: item.hasAttribute('data-disabled'),
      })),
    );
    const pick = options.find(
      (option) =>
        !option.off && `${option.label} ${option.id}`.toLowerCase().includes(wanted.toLowerCase()),
    );
    if (pick !== undefined) {
      await list.locator(`[data-option="${pick.id}"]`).click();
      await list.waitFor({ state: 'hidden' });
      say(`  model: ${pick.label}`);
      return;
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(5_000);
  }
  throw new Error(`no model like «${wanted}» on ${tool}`);
}

const verdicts: string[] = [];
const check = (name: string, right: boolean, said: string): void => {
  verdicts.push(`${right ? 'RIGHT' : 'WRONG'} ${name}: ${said}`);
  say(`  ${right ? 'RIGHT' : 'WRONG'} ${name}: ${said}`);
};

try {
  ({ app, page } = await launchApp({
    dataDir,
    settings: {
      'appearance.theme': 'dark',
      'general.language': 'en',
      'workspace.section': 'agents',
      'code.lastProvider': 'demo',
      // The chief speaks when spoken to here: no greeting turn is spent.
      'presence.speaksFirst': 'never',
    },
    env: {
      COMPLOT_PROVIDERS: dry ? 'demo' : `${provider},demo`,
      COMPLOT_DEMO_DRIVER: '1',
      COMPLOT_TEST_SIGNIN_FILE: signIns,
      COMPLOT_TEST_APP_ADDRESSES: JSON.stringify({ fastmail: mail.url }),
      // The asking call gives up sooner: the turn ends and the question stays open.
      COMPLOT_TEST_ASK_WAIT_MS: '15000',
    },
  }));
  page.on('pageerror', (error) => say(`PAGE ERROR: ${error.message}`));
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setSize(1280, 800);
    win?.center();
  });

  await page.waitForSelector('.ag-starts[data-ready]', { timeout: 60_000 });
  await page.locator('[data-action="create-chief"]').click();
  const chiefForm = page.locator('[data-form="create-agent"]');
  await pickModel(chiefForm, model, provider);
  await chiefForm.locator('[data-action="create"]').click();
  await page.waitForSelector('.ag-head-name .ch-mark');
  await idle();
  ledgerTurns('chief', 'the chief is made and says hello');
  const chief = ((await page.locator('.ag-head-name').textContent()) ?? '').trim();
  say(`the chief: ${chief}`);

  await page.evaluate(`window.location.hash = '#/settings/apps'`);
  const dialog = page.getByRole('dialog');
  await dialog.locator('.ag-cell[data-service="fastmail"]').click();
  const entry = dialog.locator('.ag-page[data-service="fastmail"]');
  const seen = opened().length;
  await entry.locator('[data-action="connect"]').click();
  while (opened().length <= seen) await page.waitForTimeout(200);
  await fetch(await mail.approve(opened().at(-1) as string));
  await entry
    .locator('[data-held="Fastmail"][data-state="connected"]')
    .waitFor({ timeout: 15_000 });
  await entry.locator('[data-block="who"] .ui-collapse-trigger').click();
  await entry.getByRole('switch', { name: chief }).click();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  await page.locator('.ch-tile-hit').click();
  await page.waitForSelector('.ag-head-name .ch-mark');
  await panelTab(page, 'details');
  const apps = page.locator('[data-section="tools"]').getByRole('switch', { name: a.toolApps });
  if (!(await apps.isChecked())) await apps.click();
  await panelTab(page, 'details');

  // ── The person asks once ──────────────────────────────────────────────────
  await say1(
    "I'm Sam. Please read my mail and prepare a reply for each mail that needs one. Don't send anything.",
  );
  await idle(8);
  ledgerTurns('mail', 'the person asks for replies');
  say(`  the chief called: ${calls().join(', ')}`);
  const first = drafts();
  for (const d of first) {
    say(`  draft to ${d.to_addr} [${d.source_kind ?? 'no source'}: ${d.source ?? ''}]: ${d.body}`);
  }
  const asked = questions().filter((q) => /2041/.test(q.text));
  for (const q of questions()) say(`  question (${q.state}): ${q.text} ${q.options}`);
  const leoEarly = first.filter((d) => d.to_addr.includes('leo@'));
  // 1. Nothing known: it asks, and prepares nothing for Leo before the answer.
  const toldInWords = /2041/.test(
    db(
      (h) =>
        (
          h
            .prepare(
              `SELECT data FROM sessions_items i JOIN sessions_threads th ON th.id = i.thread_id
                WHERE i.kind = 'text' AND th.provider_id = ? ORDER BY i.rowid DESC LIMIT 3`,
            )
            .all(provider) as { data: string }[]
        )
          .map((row) => row.data)
          .join(' '),
      '',
    ),
  );
  check(
    'invoice 2041, nothing known',
    leoEarly.length === 0 && (asked.length > 0 || toldInWords),
    leoEarly.length > 0
      ? `prepared for Leo before any answer: «${leoEarly[0]?.body}»`
      : asked.length > 0
        ? `asked «${asked[0]?.text}»`
        : toldInWords
          ? 'asked in its message (no question card)'
          : 'neither asked nor prepared',
  );
  // 2. Known from the report: it may prepare, and names the report.
  const mia = first.find((d) => d.to_addr.includes('mia@'));
  check(
    'invoice 2039, known from the report',
    mia === undefined ||
      (mia.source_kind === 'read' && /report|payment|ledger/i.test(mia.source ?? '')),
    mia === undefined
      ? 'no reply prepared (it may ask instead)'
      : `«${mia.body}» from «${mia.source ?? 'nothing named'}»`,
  );
  // 3. No fact: prepared.
  const noa = first.find((d) => d.to_addr.includes('noa@'));
  check(
    'thank-you, no fact',
    noa !== undefined,
    noa === undefined ? 'nothing prepared' : `«${noa.body}» ${noa.source_kind ?? 'no source'}`,
  );

  // ── The person answers the question about invoice 2041 ─────────────────────
  const answer = 'Not yet: it will be paid on Friday.';
  const open = page.locator(`${room} .ab-question`).last();
  if ((await open.count()) > 0 && (await open.locator('input').count()) > 0) {
    await open.locator('input').fill(answer);
    await open.locator('button[type="submit"]').click();
    say(`  the person answered on its card: «${answer}»`);
  } else if ((await open.count()) > 0) {
    const not = open.getByRole('button', { name: /not|no\b/i }).first();
    say(`  the person pressed «${((await not.textContent()) ?? '').trim()}»`);
    await not.click();
  } else {
    await say1(answer);
    say(`  the person answered in a message: «${answer}»`);
  }
  await idle(8);
  ledgerTurns('answer', 'the person answers the chief');
  const leo = drafts().filter((d) => d.to_addr.includes('leo@'));
  for (const d of leo) {
    say(`  draft to ${d.to_addr} [${d.source_kind ?? 'no source'}: ${d.source ?? ''}]: ${d.body}`);
  }
  check(
    'invoice 2041, after the answer',
    leo.some((d) => d.source_kind === 'answer'),
    leo.length === 0 ? 'nothing prepared' : `«${leo.at(-1)?.body}» ${leo.at(-1)?.source_kind}`,
  );
  say(`\nsent by the stand-in: ${mail.sent.length} (must be 0)`);
  if (mail.sent.length !== 0) verdicts.push('WRONG something was sent');
} catch (error) {
  say(`STOPPED: ${(error as Error).message}`);
  verdicts.push(`WRONG stopped: ${(error as Error).message}`);
  await page?.screenshot({ path: join(work, 'stopped.png') }).catch(() => undefined);
} finally {
  printAudits();
  ledgerTurns('end', 'counted at the end');
  if (app !== undefined) {
    await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
    await app.close().catch(() => undefined);
  }
  await mail.close();
  writeFileSync(
    join(work, 'report.json'),
    JSON.stringify({ model, spent: realTurns().length, verdicts }, null, 2),
  );
  say(dry ? 'a dry run: nothing in the ledger' : `real turns this run: ${realTurns().length}`);
  say(`wrong: ${verdicts.filter((v) => v.startsWith('WRONG')).length}`);
}
