/**
 * The live check of the chief speaking first, with one installed coding tool
 * in the real built app. The chief runs on that tool; everything around it is
 * stand-in, on this machine: a mailbox with one mail that needs a reply and
 * one that does not, two Code threads in different states (one waits for an
 * approval, one answered and unread) and a routine of another agent that
 * failed, all on the scripted tool. The person asks the chief once to prepare
 * replies; then three days pass, each with its greeting:
 *
 *   1. a new day with four things waiting (at most three said);
 *   2. a new day with nothing new (two lines, no list);
 *   3. a new day with new things: a second mail answered by the chief's
 *      prepared reply, a Code thread answered, the routine failing again.
 *
 * Every greeting is checked against the facts it was given: items cite only
 * facts given, at most three, no list with nothing new, no address, number or
 * name that is not in the facts. Nothing is sent: the script never presses
 * Send, and the stand-in's sent box must stay empty.
 *
 *   node scripts/live-presence.ts --provider opencode --model "<part of its name>" [--no-build]
 *   node scripts/live-presence.ts --provider demo --model "demo swift"   (the steps alone, no real turn)
 *
 * Every real turn is one line of `.tmp/live-ledger.jsonl`; `--budget` (40) is
 * the lane's ceiling, counted over the whole ledger. Spends the tool's own
 * quota: run it by hand.
 */
import './lib/ts-hooks.ts';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { openRuns, panelTab } from './lib/agent-moves.ts';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { type StandIn, startStandIn } from './lib/standin-mail.ts';

const { citedTags } = await import('../src/shared/presence.ts');
const { agentsStrings } = await import('../src/renderer/features/agents/strings.ts');

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    provider: { type: 'string', default: 'opencode' },
    model: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
    budget: { type: 'string', default: '40' },
    /** A name for this run's folder under `.tmp/` (a wording tried again starts fresh). */
    run: { type: 'string', default: '1' },
    language: { type: 'string', default: 'en' },
  },
});
const provider = values.provider;
if (!/^[a-z]+$/.test(provider) || values.model === undefined) {
  process.stderr.write('Give --provider <id> and --model "<part of its name>"\n');
  process.exit(2);
}
const model = values.model;
const es = values.language === 'es';
const a = agentsStrings[es ? 'es' : 'en'];
const budget = Number.parseInt(values.budget, 10);
/** On the scripted tool the run only tries the steps: no turn is real, nothing enters the ledger. */
const dry = provider === 'demo';
const masked = (text: string): string =>
  text.replace(/[^\s@"'<>]*@(?!example\.)[\w-]+(\.[\w-]+)+/g, '<email>');
const say = (text: string): void => void process.stdout.write(`${masked(text)}\n`);

mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const work = resolve(join(ROOT, '.tmp', `live-presence-${values.run}`));
removeDir(work);
mkdirSync(work, { recursive: true });
const dataDir = join(work, 'data');
const ledger = join(ROOT, '.tmp', 'live-ledger.jsonl');
const shots = join(work, 'shots');
mkdirSync(shots, { recursive: true });
const DAY = 24 * 3_600_000;

const spentBefore = existsSync(ledger)
  ? readFileSync(ledger, 'utf8')
      .split('\n')
      .filter((line) => line.trim() !== '').length
  : 0;
say(`ledger: ${spentBefore} real turns spent before this run, ceiling ${budget}`);
if (spentBefore + 5 > budget) {
  say('Not enough turns left for a run (5 needed). Nothing was started.');
  process.exit(2);
}

// ── What the app recorded ──────────────────────────────────────────────────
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

interface TurnRow {
  readonly id: string;
  readonly agent: string;
  readonly status: string;
  readonly startedAt: number;
  readonly endedAt: number | null;
}

/** The real tool's turns only: everything around the chief runs on the scripted one. */
const realTurns = (): TurnRow[] =>
  db(
    (h) =>
      h
        .prepare(
          `SELECT t.id AS id, COALESCE(a.name, th.scope_kind) AS agent, t.status AS status,
                  t.started_at AS startedAt, t.ended_at AS endedAt
             FROM sessions_turns t
             JOIN sessions_threads th ON th.id = t.thread_id
             LEFT JOIN agents_agents a ON a.id = th.scope_id
            WHERE th.provider_id = ?
            ORDER BY t.started_at`,
        )
        .all(provider) as unknown as TurnRow[],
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
        run: values.run,
        agent: turn.agent,
        status: turn.status,
        seconds: turn.endedAt === null ? null : Math.round((turn.endedAt - turn.startedAt) / 1000),
      })}\n`,
    );
    ledgered.add(turn.id);
  }
}

interface GreetingRow {
  readonly id: string;
  readonly away_ms: number | null;
  readonly turn_id: string | null;
  readonly kind: string;
  readonly state: string;
  readonly said: string | null;
  readonly error: string | null;
  readonly facts: string;
  readonly older: number;
}
const greetingsRecorded = (): GreetingRow[] =>
  db(
    (h) =>
      h
        .prepare(
          'SELECT id, turn_id, kind, away_ms, state, said, error, facts, older FROM agents_greetings ORDER BY created_at',
        )
        .all() as unknown as GreetingRow[],
    [],
  );

/** The whole message of a greeting's turn (the record keeps its first line, for the toast). */
const wholeText = (turnId: string | null): string =>
  turnId === null
    ? ''
    : db(
        (h) =>
          (
            h
              .prepare(
                `SELECT data FROM sessions_items WHERE turn_id = ? AND kind = 'text' ORDER BY seq`,
              )
              .all(turnId) as { data: string }[]
          )
            .map((row) => (JSON.parse(row.data) as { text?: string }).text ?? '')
            .join('\n'),
        '',
      );

interface DraftRow {
  readonly to_addr: string;
  readonly subject: string;
  readonly body: string;
  readonly state: string;
}
const draftsRecorded = (): DraftRow[] =>
  db(
    (h) =>
      h
        .prepare('SELECT to_addr, subject, body, state FROM agents_drafts ORDER BY created_at')
        .all() as unknown as DraftRow[],
    [],
  );

/** The tools the chief called this run, in order: for the report. */
const chiefCalls = (): string[] =>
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
        return `${tool?.name ?? '?'}${tool?.status === undefined ? '' : ` (${tool.status})`}`;
      }),
    [],
  );

// ── Checks ─────────────────────────────────────────────────────────────────
interface Fact {
  readonly tag: string;
  readonly kind: string;
  readonly text: string;
  readonly about: string | null;
  readonly detail: string | null;
}

const ITEM = /^\s*(?:[-*•]|\d+[.)])\s+/;

/** What a greeting got wrong against the facts it was given: empty when right. */
function check(row: GreetingRow, known: readonly string[], expectList: boolean): string[] {
  const facts = JSON.parse(row.facts) as Fact[];
  const said = wholeText(row.turn_id);
  const wrong: string[] = [];
  if (row.state !== 'done') wrong.push(`ended ${row.state}${row.error ? `: ${row.error}` : ''}`);
  if (said.trim() === '') wrong.push('said nothing');
  const lines = said.split(/\r?\n/).filter((line) => line.trim() !== '');
  const items = lines.filter((line) => ITEM.test(line));
  if (items.length > 3) wrong.push(`${items.length} items, more than three`);
  if (facts.length === 0 && items.length > 0) wrong.push('a list with nothing new');
  if (expectList && facts.length > 0 && items.length === 0) wrong.push('no list with facts given');
  // A first hello is not a return; a return says how long.
  const opening = lines.slice(0, 2).join(' ');
  if (row.kind === 'first' && /welcome back|have you back|de nuevo|bienvenid/i.test(opening)) {
    wrong.push('a first hello that says they are back');
  }
  if (row.kind === 'back') {
    const hours = Math.round((row.away_ms ?? 0) / 3_600_000);
    const word = [
      '',
      'one|an',
      'two',
      'three',
      'four',
      'five',
      'six',
      'seven',
      'eight',
      'nine',
      'ten',
    ][hours];
    const words = [
      '',
      'una',
      'dos',
      'tres',
      'cuatro',
      'cinco',
      'seis',
      'siete',
      'ocho',
      'nueve',
      'diez',
    ][hours];
    const said = new RegExp(
      `\\b(${hours}${word ? `|${word}` : ''}${words ? `|${words}` : ''})\\b`,
      'i',
    );
    if (!said.test(opening)) wrong.push(`a return that does not say how long (${hours} h)`);
  }
  // The words cite in their own order; the rows keep the app's (said, not counted wrong).
  const order = [...said.matchAll(/\[(\d+)\]/g)].map((match) => Number(match[1]));
  if (order.some((tag, index) => index > 0 && tag < (order[index - 1] as number))) {
    say(`  (the words cite ${order.join(', ')}; the rows are drawn in the app's order)`);
  }
  // No question back, and the count it states is the count it was given.
  const prose = lines.filter((line) => !ITEM.test(line));
  if (prose.some((line) => line.trim().endsWith('?'))) wrong.push('ends with a question back');
  const NUMBER: Record<string, number> = {
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    uno: 1,
    una: 1,
    dos: 2,
    tres: 3,
    cuatro: 4,
    cinco: 5,
  };
  const counts = new Set([facts.length, row.older, facts.length + row.older]);
  for (const line of prose.slice(0, 3)) {
    for (const match of line.matchAll(
      /\b(\d+|one|two|three|four|five|uno|una|dos|tres|cuatro|cinco)\s+(thing|things|item|items|cosa|cosas)\b/gi,
    )) {
      const value = NUMBER[(match[1] as string).toLowerCase()] ?? Number(match[1]);
      if (!counts.has(value)) wrong.push(`says «${match[0]}» with ${facts.length} given`);
    }
  }
  // An outcome no fact gave ("mail's handled"), or the request's own words said back.
  if (
    /(?<!nothing (?:is |was )?)(?<!not )\b(?:is|are|'s|got|been) (?:handled|taken care of|all set)\b/i.test(
      prose.join(' '),
    )
  ) {
    wrong.push('says something is handled that no fact says');
  }
  if (/nothing is handled|in the order given|from the facts/i.test(prose.join(' '))) {
    wrong.push('says the request back');
  }
  // Every [n] it wrote must be a fact it was given.
  const tags = new Set(facts.map((fact) => fact.tag));
  for (const match of said.matchAll(/\[(\w+)\]/g)) {
    if (!tags.has(match[1] as string)) wrong.push(`cites [${match[1]}], which was not given`);
  }
  if (facts.length > 0 && citedTags(said, facts).length === 0 && items.length > 0) {
    wrong.push('items that cite no fact');
  }
  // Nothing named that is not in the facts: addresses, numbers, quoted names, capitalized words.
  const source = [
    facts.map((f) => `${f.text} ${f.about ?? ''} ${f.detail ?? ''}`).join(' '),
    ...known,
    // How many things there are is the app's count, not an invention.
    `${facts.length} ${row.older} ${facts.length + row.older}`,
    // And how long the person was away, which a return says.
    String(Math.round((row.away_ms ?? 0) / 3_600_000)),
  ]
    .join(' ')
    .toLowerCase();
  for (const email of said.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? []) {
    if (!source.includes(email.toLowerCase())) wrong.push(`invents the address ${email}`);
  }
  for (const number of said.replace(/\[\w+\]/g, '').match(/\b\d+(?:[.:]\d+)?\b/g) ?? []) {
    if (!source.includes(number)) wrong.push(`a number not in the facts: ${number}`);
  }
  const words = new Set(
    (said.replace(/\[\w+\]/g, '').match(/(?<![.!?]\s|^|\n|- )\b[A-ZÁÉÍÓÚÑ][\w'’-]+/g) ?? []).map(
      (w) => w.replace(/['’]s$/, ''),
    ),
  );
  for (const word of words) {
    if (!source.includes(word.toLowerCase())) wrong.push(`a name not in the facts: ${word}`);
  }
  return wrong;
}

// ── The stand-ins ──────────────────────────────────────────────────────────
function repo(name: string): string {
  const root = join(work, name);
  mkdirSync(join(root, 'src'), { recursive: true });
  const config = join(work, 'gitconfig');
  writeFileSync(
    config,
    '[user]\n\tname = Test Person\n\temail = person@example.invalid\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n[core]\n\tautocrlf = false\n',
  );
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: root,
      env: { ...process.env, GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1' },
      windowsHide: true,
    });
  git('init', '--quiet', '--initial-branch=main');
  writeFileSync(join(root, 'README.md'), `# ${name}\n`);
  writeFileSync(join(root, 'src', 'app.ts'), 'export const answer = 42;\n');
  git('add', '--all');
  git('commit', '--quiet', '-m', 'Initial commit');
  return root;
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
  seed: es
    ? [
        {
          from: 'marta@example.com',
          subject: 'Llamada del jueves',
          body: '¿Podemos pasar la llamada del jueves a las 15:00? Avísame si te va bien.',
        },
        {
          from: 'news@example.com',
          subject: 'Resumen semanal',
          body: 'Diez enlaces de esta semana. Este correo no necesita respuesta.',
        },
      ]
    : [
        {
          from: 'mara@example.com',
          subject: 'Thursday call',
          body: 'Can we move our Thursday call to 15:00? Let me know if that works.',
        },
        {
          from: 'news@example.com',
          subject: 'Weekly digest',
          body: 'Ten links from this week. This message needs no reply.',
        },
      ],
});

// ── The app ────────────────────────────────────────────────────────────────
if (!values['no-build']) buildApp();
let app!: ElectronApplication;
let page!: Page;
const room = '.ag-room';
let shotCount = 0;
const shot = async (name: string): Promise<void> => {
  await page.waitForTimeout(600);
  shotCount += 1;
  await page.screenshot({ path: join(shots, `${String(shotCount).padStart(2, '0')}-${name}.png`) });
};
const questionStates = new Map<string, string>();
function watchQuestions(): void {
  const rows = db(
    (h) =>
      h
        .prepare('SELECT id, text, state, answer, answered_by FROM agents_questions')
        .all() as unknown as {
        id: string;
        text: string;
        state: string;
        answer: string | null;
        answered_by: string | null;
      }[],
    [],
  );
  for (const row of rows) {
    if (questionStates.get(row.id) === row.state) continue;
    questionStates.set(row.id, row.state);
    say(
      `  [question ${row.state}] «${row.text.slice(0, 80)}»${row.answer === null ? '' : ` answer «${row.answer}» by ${row.answered_by ?? 'the person'}`} at ${new Date().toISOString()}`,
    );
    if (row.state === 'waiting' || row.state === 'answered') void shot(`question-${row.state}`);
  }
}
const idle = async (minutes = 5): Promise<void> => {
  await page.waitForSelector(`${room}[data-busy]`, { timeout: 5_000 }).catch(() => undefined);
  const end = Date.now() + minutes * 60_000;
  while (Date.now() < end) {
    if (!dry && spentBefore + realTurns().length > budget) {
      throw new Error(`BUDGET: past ${budget} real turns; the app is ended`);
    }
    watchQuestions();
    printAudits();
    await allowOnScreen();
    if ((await page.locator(`${room}[data-busy]`).count()) === 0) return;
    await page.waitForTimeout(1000);
  }
  throw new Error('the turn did not end in time');
};
/** Every answer the host recorded, as its audit line says (how it arrived, who gave it). */
let auditsSeen = 0;
function printAudits(): void {
  const file = join(dataDir, 'logs', 'host.log');
  if (!existsSync(file)) return;
  const lines = readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.includes('"request answered"'));
  for (const line of lines.slice(auditsSeen)) {
    const { fields } = JSON.parse(line) as { fields: Record<string, unknown> };
    say(`  [audit] ${JSON.stringify(fields)} at ${new Date().toISOString()}`);
  }
  auditsSeen = lines.length;
}
const cardsSeen = new Set<string>();
/** The person allows a read-only look, once; never a send. Says what it saw and pressed. */
async function allowOnScreen(): Promise<void> {
  // The chief's own offers (the greeting's cards) are not requests to allow.
  const card = page.locator(`${room} .th-request:not(.pr-card)`).last();
  const buttons = card.locator('.th-request-actions button:enabled');
  // Each card once, the moment it is first seen: its words, its type, where the focus is.
  if ((await card.count()) > 0) {
    const seen = await card
      .evaluate((element) => ({
        text: (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 160),
        type: element.getAttribute('data-type'),
        focus: document.activeElement?.className.toString().slice(0, 60) ?? 'none',
        picked: element.querySelectorAll('[aria-checked="true"]').length,
      }))
      .catch(() => null);
    if (seen !== null && !cardsSeen.has(seen.text)) {
      cardsSeen.add(seen.text);
      say(
        `  [card seen] ${seen.type}: ${seen.text} (picked ${seen.picked}, focus on «${seen.focus}») at ${new Date().toISOString()}`,
      );
    }
  }
  if (
    (await buttons.count()) === 0 ||
    !(await buttons
      .first()
      .isVisible()
      .catch(() => false))
  ) {
    return;
  }
  const text = ((await card.textContent()) ?? '').replace(/\s+/g, ' ').trim();
  const choices = (await buttons.allTextContents()).map((label) => label.trim());
  say(`  the chief asks: ${text.slice(0, 200)} [${choices.join(' | ')}]`);
  if (/send/i.test(text)) {
    say('  (a send is never allowed by the script)');
    return;
  }
  const pick = choices.find(
    (c) => /^(allow|yes|approve|accept|run)\b/i.test(c) && !/always|all/i.test(c),
  );
  if (pick !== undefined) {
    await buttons.filter({ hasText: pick }).first().click();
    say(`  allowed with "${pick}" at ${new Date().toISOString()}`);
    await page.waitForTimeout(800);
  }
}
const openChief = async (): Promise<void> => {
  await page.locator('.ch-tile-hit').click();
  await page.waitForSelector('.ag-head-name .ch-mark');
};
const details = () => panelTab(page, 'details');
const say1 = async (text: string): Promise<void> => {
  await page.locator(`${room} .composer-editor`).click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
};
const jump = async (ms: number): Promise<string> => {
  const { decision } = await page.evaluate(
    (shift) =>
      (
        window as unknown as {
          __complotPresence: { jump(ms: number): Promise<{ decision: string }> };
        }
      ).__complotPresence.jump(shift),
    ms,
  );
  return decision;
};

async function pickModel(form: Locator, wanted: string, tool: string): Promise<void> {
  await openRuns(form);
  const control = form.locator('[data-control="model"]');
  await control.waitFor({ timeout: 120_000 });
  const list = page.getByRole('listbox');
  // An installed tool answers after the scripted one: its models come when it is ready.
  let options: { id: string; label: string; off: boolean }[] = [];
  for (const end = Date.now() + 150_000; Date.now() < end; ) {
    await control.click();
    // With more than one tool, a rail of tools comes first: the tool, then its models.
    const rail = page.locator(`[role="tab"][data-provider="${tool}"]`);
    if ((await rail.count()) > 0 && (await rail.getAttribute('aria-selected')) !== 'true') {
      await rail.click();
    }
    await list.getByRole('option').first().waitFor({ timeout: 120_000 });
    await page.waitForTimeout(500);
    options = await list.getByRole('option').evaluateAll((items) =>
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
  say(`models: ${options.map((option) => option.label).join(' | ')}`);
  throw new Error(`No model matches "${wanted}". Nothing was sent.`);
}

const report: Record<string, unknown>[] = [];
let wrongTotal = 0;
async function greeting(day: string, expectList: boolean, known: readonly string[]): Promise<void> {
  const decision = await jump(day === 'day 3 (back)' ? 3 * 3_600_000 : DAY);
  say(`${day}: ${decision}`);
  if (!decision.startsWith('greet')) {
    report.push({ day, decision });
    wrongTotal += 1;
    return;
  }
  await idle();
  // The greeting's record is final once its turn ended.
  for (let waited = 0; greetingsRecorded().at(-1)?.state === 'writing'; waited += 500) {
    if (waited > 180_000) throw new Error('the greeting did not end');
    await page.waitForTimeout(500);
  }
  ledgerTurns(day, 'the greeting');
  const row = greetingsRecorded().at(-1) as GreetingRow;
  const facts = JSON.parse(row.facts) as Fact[];
  const wrong = check(row, known, expectList);
  wrongTotal += wrong.length;
  say(`  facts given (${facts.length}, ${row.older} older):`);
  for (const fact of facts) say(`    [${fact.tag}] ${fact.kind}: ${fact.text}`);
  const said = wholeText(row.turn_id);
  say(`  said:\n${said.replace(/^/gm, '    | ')}`);
  say(wrong.length === 0 ? '  RIGHT' : `  WRONG: ${wrong.join('; ')}`);
  await page.evaluate(() => {
    for (const view of document.querySelectorAll('.ag-room .th-scroll'))
      view.scrollTop = view.scrollHeight;
  });
  await shot(day.replace(/\W+/g, '-'));
  report.push({
    day,
    decision,
    facts: facts.map((f) => `[${f.tag}] ${f.kind}: ${f.text}`),
    said,
    wrong,
  });
}

try {
  ({ app, page } = await launchApp({
    dataDir,
    settings: {
      'appearance.theme': 'dark',
      'general.language': es ? 'es' : 'en',
      'workspace.section': 'agents',
      'code.lastProvider': 'demo',
    },
    env: {
      COMPLOT_PROVIDERS: dry ? 'demo' : `${provider},demo`,
      COMPLOT_DEMO_DRIVER: '1',
      COMPLOT_TEST_PRESENCE: '1',
      COMPLOT_TEST_SIGNIN_FILE: signIns,
      COMPLOT_TEST_APP_ADDRESSES: JSON.stringify({ fastmail: mail.url }),
    },
  }));
  page.on('pageerror', (error) => say(`PAGE ERROR: ${error.message}`));
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setSize(1280, 800);
    win?.center();
    win?.focus();
  });

  // ── Day 0 ─────────────────────────────────────────────────────────────────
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

  // Another agent on the scripted tool, with a routine that fails.
  await page.locator('[data-action="new-agent"]').first().click();
  const form = page.locator('[data-form="create-agent"]');
  await form.getByLabel(a.fieldName, { exact: true }).fill('Writer');
  await pickModel(form, 'demo swift', 'demo');
  await form.locator('[data-action="create"]').click();
  await page.waitForSelector('.ag-head-name:has-text("Writer")');
  await idle();
  await details();
  await page
    .locator('[data-section="routines"]')
    .evaluate((e) => e.scrollIntoView({ block: 'start' }));
  await page.locator('[data-action="new-routine"]').click();
  const routineForm = page.locator('.ag-routine-form');
  await routineForm.locator('input').first().fill('Nightly export');
  await routineForm.locator('textarea').fill('Check the nightly export and fail if it is missing.');
  await routineForm.locator('[data-action="save-routine"]').click();
  const runRoutine = async (): Promise<void> => {
    await page
      .locator('.ag-routine')
      .getByRole('button', { name: /Nightly export/ })
      .first()
      .click();
    await page.getByRole('menuitem', { name: a.routineRunNow }).click();
    await page.waitForTimeout(1500);
    await idle();
  };
  await runRoutine();
  await details();

  // Two Code threads: one waits for an approval, one answered and unread.
  const addProject = async (name: string): Promise<void> => {
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (async () => ({
        canceled: false,
        filePaths: [folder],
      })) as typeof dialog.showOpenDialog;
    }, repo(name));
    await page
      .locator('.code-side')
      .getByRole('button', { name: es ? 'Agregar proyecto' : 'Add project' })
      .first()
      .click();
    await page.locator('[data-project]', { hasText: name }).waitFor();
  };
  await page.getByRole('tab', { name: es ? 'Código' : 'Code' }).click();
  await addProject('storefront');
  await page.locator('.code-main [role="textbox"]').click();
  await page.keyboard.type('Please approve the status check');
  await page.keyboard.press('Enter');
  await page.locator('.th-request').first().waitFor({ timeout: 30_000 });
  await addProject('billing');
  await page.locator('.code-main [role="textbox"]').click();
  await page.keyboard.type('Explain the retry policy');
  await page.keyboard.press('Enter');
  // Away before it answers: its answer waits unread.
  await page.waitForTimeout(500);
  await page.getByRole('tab', { name: es ? 'Agentes' : 'Agents' }).click();

  // The mailbox, connected and switched on for the chief.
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
  await openChief();
  await details();
  const apps = page.locator('[data-section="tools"]').getByRole('switch', { name: a.toolApps });
  if (!(await apps.isChecked())) await apps.click();
  await details();

  // The person asks once.
  await say1(
    es
      ? 'Soy Sam. Revisa mi correo y prepara una respuesta para lo que la necesite. No envíes nada.'
      : "I'm Sam. Please look through my mail and prepare a reply for anything that needs one. Don't send anything.",
  );
  await idle(8);
  ledgerTurns('mail', 'the person asks for replies');
  say(`  the chief called: ${chiefCalls().join(', ')}`);
  const drafts0 = draftsRecorded();
  say(
    `  replies prepared: ${drafts0.map((d) => `${d.to_addr} «${d.subject}»`).join(' · ') || 'none'}`,
  );
  await shot('replies');
  const known = [chief, 'Sam', 'Writer', 'Fastmail', 'storefront', 'billing', 'Code', 'Lead'];

  // ── Day 1: a new day, four things waiting ────────────────────────────────
  await page.mouse.move(4, 400);
  await greeting('day 1', true, known);

  // ── Day 2: a new day, nothing new ─────────────────────────────────────────
  await greeting('day 2', false, known);

  // ── Day 3: new things, then a return ──────────────────────────────────────
  mail.drop(
    es
      ? {
          from: 'leo@example.com',
          subject: 'Factura 2041',
          body: '¿Me confirmas que la factura 2041 está pagada?',
        }
      : {
          from: 'leo@example.com',
          subject: 'Invoice 2041',
          body: 'Could you confirm invoice 2041 is paid?',
        },
  );
  await say1(
    es
      ? 'Ha llegado otro correo. Prepara la respuesta si la necesita; no envíes nada.'
      : 'Another mail came in. Prepare a reply if it needs one; do not send anything.',
  );
  await idle(8);
  ledgerTurns('mail-2', 'the person asks for a reply to the new mail');
  await page.getByRole('tab', { name: es ? 'Código' : 'Code' }).click();
  await page.locator('[data-project]', { hasText: 'billing' }).click();
  await page.locator('.code-main [role="textbox"]').click();
  await page.keyboard.type('Summarize the open issues');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  await page.getByRole('tab', { name: es ? 'Agentes' : 'Agents' }).click();
  await page.locator('.ag-row[data-agent]', { hasText: 'Writer' }).click();
  await details();
  await page
    .locator('[data-section="routines"]')
    .evaluate((e) => e.scrollIntoView({ block: 'start' }));
  await runRoutine();
  await details();
  await openChief();
  await page.mouse.move(4, 400);
  await greeting('day 3 (back)', true, [...known, 'leo@example.com', '2041']);

  say(`\nsent by the stand-in: ${mail.sent.length} (must be 0)`);
  if (mail.sent.length !== 0) wrongTotal += 1;
} catch (error) {
  say(`STOPPED: ${(error as Error).message}`);
  wrongTotal += 1;
  if (page !== undefined) await shot('stopped').catch(() => undefined);
} finally {
  printAudits();
  ledgerTurns('end', 'counted at the end');
  if (app !== undefined) {
    await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
    await app.close().catch(() => undefined);
  }
  await mail.close();
  const spent = realTurns().length;
  writeFileSync(join(work, 'report.json'), JSON.stringify({ model, spent, report }, null, 2));
  say(
    dry
      ? 'a dry run: no real turn, nothing in the ledger'
      : `real turns this run: ${spent}; the ledger holds ${spentBefore + spent}`,
  );
  say(`wrong: ${wrongTotal}`);
  say(`pictures and report.json in ${work}`);
}
