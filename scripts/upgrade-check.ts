/**
 * Opens data folders written by an earlier build with this build, to see that a
 * person's own data survives an update: the host applies its migrations with no
 * error, nothing the person had is lost, and the Agents section draws what was
 * there.
 *
 *   node scripts/upgrade-check.ts --from <a folder holding data folders> [--no-build]
 *
 * `--from` is searched two levels down for folders that hold a `complot.db`
 * (an earlier build's worktree `.tmp` holds one per test run). Each is copied
 * to `.tmp/upgrade-check/` first: the original is never opened. Scripted tool
 * only; no installed tool is started. Pictures go beside each copy.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { buildApp, launchApp, ROOT } from './lib/app.ts';

const { values } = parseArgs({
  options: { from: { type: 'string' }, 'no-build': { type: 'boolean', default: false } },
});
if (values.from === undefined) {
  process.stderr.write('Give --from <a folder holding data folders>\n');
  process.exit(2);
}
const say = (text: string): void => void process.stdout.write(`${text}\n`);

/** What a person would miss: one row lost in any of these is a failure. */
const KEPT = [
  'agents_agents',
  'agents_routines',
  'agents_memories',
  'agents_messages',
  'agents_rooms',
  'sessions_threads',
  'sessions_turns',
  'sessions_items',
] as const;

function found(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string, depth: number): void => {
    if (existsSync(join(dir, 'complot.db'))) {
      out.push(dir);
      return;
    }
    if (depth === 0) return;
    for (const name of readdirSync(dir)) {
      const next = join(dir, name);
      if (statSync(next).isDirectory()) walk(next, depth - 1);
    }
  };
  walk(resolve(root), 2);
  return out;
}

function read(dataDir: string): { rows: Record<string, number>; versions: Record<string, number> } {
  const db = new DatabaseSync(join(dataDir, 'complot.db'), { readOnly: true });
  try {
    const tables = new Set(
      (
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as {
          name: string;
        }[]
      ).map((row) => row.name),
    );
    const rows: Record<string, number> = {};
    for (const table of KEPT) {
      if (!tables.has(table)) continue;
      rows[table] = (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
    }
    const versions: Record<string, number> = {};
    for (const row of db
      .prepare('SELECT domain, MAX(version) AS v FROM _migrations GROUP BY domain')
      .all() as { domain: string; v: number }[]) {
      versions[row.domain] = row.v;
    }
    return { rows, versions };
  } finally {
    db.close();
  }
}

/** How many migrations this build knows, per domain, read from its own lists. */
function known(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const domain of readdirSync(join(ROOT, 'src', 'host'))) {
    const file = join(ROOT, 'src', 'host', domain, 'migrations.ts');
    if (!existsSync(file)) continue;
    out[domain] = [...readFileSync(file, 'utf8').matchAll(/^\s+name: '([^']+)'/gm)].length;
  }
  return out;
}

const folders = found(values.from);
if (folders.length === 0) {
  process.stderr.write(`No data folder under ${values.from}\n`);
  process.exit(2);
}
if (!values['no-build']) buildApp();
const work = join(ROOT, '.tmp', 'upgrade-check');
rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
const expected = known();
let failed = 0;

for (const [index, source] of folders.entries()) {
  const name = `${index + 1}-${basename(dirname(source))}`;
  const dataDir = join(work, name, 'data');
  cpSync(source, dataDir, { recursive: true });
  // The earlier build's own log is not this run's: only what this start writes is read.
  rmSync(join(dataDir, 'logs'), { recursive: true, force: true });
  const before = read(dataDir);
  const problems: string[] = [];
  const pageErrors: string[] = [];
  let rowsOnScreen = 0;
  try {
    const { app, page } = await launchApp({
      dataDir,
      settings: { 'workspace.section': 'agents' },
    });
    page.on('pageerror', (error) => pageErrors.push(error.message));
    try {
      await page.waitForTimeout(3000);
      // The chief of staff is drawn on its own card above the list, not as a row.
      rowsOnScreen =
        (await page.locator('.ag-row[data-agent]').count()) +
        (await page.locator('[data-chief]').count());
      if ((await page.locator('.ag-row[data-agent]').count()) > 0) {
        await page.locator('.ag-row[data-agent]').first().click();
        await page.locator('.ag-room').waitFor({ timeout: 15_000 });
        await page.waitForTimeout(1500);
      }
      await page.screenshot({ path: join(work, name, 'room.png') });
      const entry = page.locator('[data-action="open-schedule"]');
      if ((await entry.count()) > 0) {
        await entry.first().click();
        await page.waitForTimeout(1500);
        await page.screenshot({ path: join(work, name, 'schedule.png') });
      }
    } finally {
      await app.close();
    }
  } catch (error) {
    problems.push(
      `did not start or draw: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`,
    );
  }
  const after = read(dataDir);
  for (const table of KEPT) {
    const was = before.rows[table];
    const is = after.rows[table];
    if (was !== undefined && (is === undefined || is < was))
      problems.push(`${table}: ${was} -> ${is ?? 'gone'}`);
  }
  for (const [domain, count] of Object.entries(expected)) {
    if (count > 0 && after.versions[domain] !== count) {
      problems.push(
        `${domain}: at version ${after.versions[domain] ?? 0}, this build has ${count}`,
      );
    }
  }
  const agents = before.rows.agents_agents ?? 0;
  if (rowsOnScreen < agents) problems.push(`agents on screen: ${rowsOnScreen} of ${agents}`);
  const log = join(dataDir, 'logs', 'host.log');
  const errors = existsSync(log)
    ? readFileSync(log, 'utf8')
        .split('\n')
        .filter((line) => line.includes('"level":"error"'))
    : ['no host log was written'];
  for (const line of errors.slice(0, 5)) problems.push(`host log: ${line.slice(0, 300)}`);
  for (const message of pageErrors.slice(0, 5))
    problems.push(`page error: ${message.slice(0, 300)}`);
  say(
    `${name}: versions ${JSON.stringify(before.versions)} -> ${JSON.stringify(after.versions)} · rows ${JSON.stringify(before.rows)} -> ${JSON.stringify(after.rows)} · agents on screen ${rowsOnScreen}`,
  );
  if (problems.length === 0) say('  kept');
  else {
    failed++;
    for (const problem of problems) say(`  PROBLEM ${problem}`);
  }
}
say(
  failed === 0
    ? `all ${folders.length} data folders opened and kept`
    : `${failed} of ${folders.length} with problems`,
);
process.exit(failed === 0 ? 0 : 1);
