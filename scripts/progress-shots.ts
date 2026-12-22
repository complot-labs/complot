/**
 * Many threads at once, in the real built app and the owner's look: the board of everything in
 * progress, a list of tasks started a few at a time, a thread's work merged into its base and
 * taken back, the base brought up to date, the project's issues, and finding words.
 *
 * Everything is throwaway and local: repositories in a temp folder with a git config of their
 * own, bare repositories as remotes, the fake code host the tests use, the scripted tool, and a
 * data folder filled beforehand by the app's own host (run here, without a window) and kept under
 * `.tmp/progress-world-kept`: delete that folder to fill it again.
 *
 *   node scripts/progress-shots.ts --out <folder> [--no-build] [--acts board,list,merge,base,find]
 *     [--theme dark|light] [--language en|es] [--size 1920x1032] [--text 85] [--keep]
 */
import './lib/ts-hooks.ts';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Page } from '@playwright/test';
import type { ThreadWorkspace } from '../src/shared/code.ts';
import type { Contract } from '../src/shared/contract.ts';
import type { Project } from '../src/shared/projects.ts';
import type { Thread } from '../src/shared/sessions.ts';
import { buildApp, hostPid, launchApp, ROOT, removeDir, untilGone } from './lib/app.ts';

type Entry = typeof import('./lib/sidebar-entry.ts');

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    acts: { type: 'string', default: 'board,list,merge,base,find' },
    theme: { type: 'string', default: 'dark' },
    language: { type: 'string', default: 'en' },
    size: { type: 'string', default: '1920x1032' },
    text: { type: 'string', default: '85' },
    'no-build': { type: 'boolean', default: false },
    keep: { type: 'boolean', default: false },
    /** Fills the data folder and stops: what the script itself does, without the app. */
    'seed-only': { type: 'boolean', default: false },
  },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const LANGUAGE = values.language === 'es' ? 'es' : 'en';
const [WIDTH = 1920, HEIGHT = 1032] = values.size.split('x').map(Number);
const ACTS = new Set(values.acts.split(','));
const OUT = resolve(
  values.out,
  `${values.theme}-${LANGUAGE}-${WIDTH}${values.text === '85' ? '' : `-${values.text}`}`,
);
mkdirSync(OUT, { recursive: true });
if (!values['no-build'] && !values['seed-only']) buildApp();

const say = (text: string): void => void process.stdout.write(`${text}\n`);
const TOKEN = 'made-up-token-for-the-fake-server';

const { silent } = await import('../src/host/git/testing/sandbox.ts');
const { FakeGitHub } = await import('../src/host/hosting/testing/fake-github.ts');
const fake = await FakeGitHub.start();
fake.addToken(TOKEN, 'pat');

/**
 * The folder everything of a run is in: the repositories, their remotes and the data folder.
 * Filling it takes minutes, so it is kept as it was filled (`kept`) and every run starts from a
 * fresh copy at the same place, where the worktrees' own paths still hold.
 */
const world = resolve('.tmp', 'progress-world');
const kept = resolve('.tmp', 'progress-world-kept');
const dataDir = join(world, 'data');
const config = join(world, 'gitconfig');
const box = {
  dir: world,
  git: (cwd: string, ...args: string[]): string =>
    execFileSync('git', args, {
      cwd,
      env: { ...process.env, ...env },
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    }).replace(/\n$/, ''),
  write: (root: string, path: string, text: string): void => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  },
};
const env = {
  GIT_CONFIG_GLOBAL: config,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
  GCM_INTERACTIVE: 'never',
  COMPLOT_TEST_GITHUB_API: fake.url,
  COMPLOT_PROVIDERS: 'demo',
};
Object.assign(process.env, env);

// ------------------------------------------------------------ what is there

const CHECK = `const { readFileSync, existsSync } = require('node:fs');
const text = existsSync('src/report.ts') ? readFileSync('src/report.ts', 'utf8') : '';
if (text.includes('BROKEN')) {
  console.error('src/report.ts(3,9): error TS2322: Type string is not assignable to type number.');
  process.exit(1);
}
`;

/** What the fake code host is told at every start: it keeps nothing itself. */
interface Told {
  readonly repos: { readonly name: string; readonly bare: string }[];
  readonly pulls: {
    readonly name: string;
    readonly branch: string;
    readonly sha: string;
    readonly title: string;
    readonly state: NonNullable<Seed['pull']>;
  }[];
}
const told: Told = { repos: [], pulls: [] };

function tellHost({ repos, pulls }: Told): void {
  for (const { name, bare } of repos) fake.addRepo('acme', name, { bare });
  for (const { name, branch, sha, title, state } of pulls) {
    const made = fake.addPull('acme', name, branch, sha, {
      title,
      draft: state === 'draft',
      mergeable: state !== 'conflicts',
      mergeable_state: state === 'conflicts' ? 'dirty' : 'clean',
    });
    fake.addCheckRun('acme', name, sha, {
      name: 'test',
      ...(state === 'pending' ? { status: 'in_progress' as const } : {}),
      ...(state === 'failed'
        ? { conclusion: 'failure', summary: '1 test failed', log: 'expected 3, got 2\n' }
        : {}),
    });
    if (state === 'review') {
      const body = 'The switch forgets its value after a restart.';
      fake.addReview('acme', name, made.number, 'ana', 'CHANGES_REQUESTED', body);
    }
  }
}

function repo(name: string, hosted: boolean): string {
  const root = join(world, name);
  mkdirSync(root, { recursive: true });
  box.git(root, 'init', '--quiet', '--initial-branch=main');
  box.write(root, 'README.md', `# ${name}\n`);
  box.write(root, 'src/app.ts', "export const name = 'shop';\nexport const items = [];\n");
  box.write(root, 'check.cjs', CHECK);
  box.write(root, '.gitignore', 'node_modules\n');
  box.write(
    root,
    'package.json',
    `${JSON.stringify({ name, private: true, scripts: { typecheck: 'node check.cjs' } }, null, 2)}\n`,
  );
  box.git(root, 'add', '--all');
  box.git(root, 'commit', '--quiet', '-m', 'Set up');
  if (hosted) {
    const bare = join(world, 'remotes', 'acme', `${name}.git`);
    mkdirSync(bare, { recursive: true });
    box.git(bare, 'init', '--quiet', '--bare', '--initial-branch=main');
    told.repos.push({ name, bare });
    box.git(root, 'remote', 'add', 'origin', bare);
    box.git(root, 'push', '--quiet', '-u', 'origin', 'main');
  }
  return root;
}

type State = 'talk' | 'loose' | 'committed' | 'broken' | 'failed' | 'merged' | 'folder' | 'pull';
interface Seed {
  readonly title: string;
  readonly state: State;
  /** The pull request's own trouble, for `pull`. */
  readonly pull?: 'ready' | 'pending' | 'failed' | 'conflicts' | 'review' | 'draft';
  readonly said?: string;
}

const PROJECTS: readonly { name: string; hosted: boolean; threads: readonly Seed[] }[] = [
  {
    name: 'storefront',
    hosted: true,
    threads: [
      { title: 'Discounts per line, with tests for the edge cases', state: 'pull', pull: 'ready' },
      { title: 'Search by brand and size', state: 'pull', pull: 'failed' },
      { title: 'Move the checkout to one page', state: 'pull', pull: 'conflicts' },
      { title: 'Faster product images', state: 'pull', pull: 'pending' },
      { title: 'Redirect to the cart after signing in', state: 'loose' },
      { title: 'How does the cart keep its total?', state: 'talk', said: 'configuration' },
    ],
  },
  {
    name: 'invoices',
    hosted: false,
    threads: [
      { title: 'Totals with two tax rates', state: 'committed' },
      { title: 'Export the monthly report as a table people can open anywhere', state: 'broken' },
      { title: 'Round to the cent', state: 'merged' },
    ],
  },
  {
    name: 'mobile-app',
    hosted: true,
    threads: [
      { title: 'Push notifications on Android', state: 'failed' },
      { title: 'Dark mode in settings', state: 'pull', pull: 'review' },
      { title: 'Offline drafts', state: 'talk' },
    ],
  },
  {
    name: 'landing',
    hosted: false,
    threads: [
      { title: 'Pricing page in Spanish', state: 'folder' },
      { title: 'New hero picture', state: 'talk' },
    ],
  },
  {
    name: 'api-gateway',
    hosted: false,
    threads: [{ title: 'Rate limits per key', state: 'talk' }],
  },
  { name: 'design-system', hosted: false, threads: [{ title: 'Focus rings', state: 'talk' }] },
];

async function seed(): Promise<void> {
  // The app's own host, in one module graph, as `sidebar-measure.ts` fills its folder.
  const { createServer } = await import('vite');
  const vite = await createServer({
    root: ROOT,
    configFile: false,
    appType: 'custom',
    logLevel: 'error',
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  const entry = (await vite.ssrLoadModule(join(ROOT, 'scripts/lib/sidebar-entry.ts'))) as Entry;
  const { startKernel, RpcClient, createMemoryTransportPair } = entry;
  const { setDriverLoadersForTests, createDemoDriver } = entry;
  setDriverLoadersForTests({
    demo: async () => ({ default: (context) => createDemoDriver(context, { delayMs: 1 }) }),
  });
  const kernel = await startKernel({ dataDir, log: silent });
  const client = new RpcClient<Contract>({ timeoutMs: 90_000 });
  const [a, b] = createMemoryTransportPair();
  kernel.accept(b, { id: 'window:seed', kind: 'window' });
  client.attach(a);
  await client.call('sessions.providers');
  const threads = new Map<string, Thread>();
  const places = new Map<string, ThreadWorkspace>();
  client.on('sessions.threadChanged', (thread) => threads.set(thread.id, thread));
  client.on('code.workspaceChanged', (place) => places.set(place.threadId, place));
  const until = async (ready: () => boolean, what: string): Promise<void> => {
    for (const end = Date.now() + 90_000; !ready(); ) {
      if (Date.now() > end) throw new Error(`Timed out: ${what}`);
      await new Promise((done) => setTimeout(done, 40));
    }
  };
  for (const { name, hosted, threads: seeds } of PROJECTS) {
    const root = repo(name, hosted);
    const project: Project = await client.call('projects.add', { path: root, name: null });
    for (const { title, state, pull, said } of seeds) {
      const talk = state === 'talk' || state === 'folder';
      const { thread } = await client.call('code.startThread', {
        projectId: project.id,
        workspace: talk ? 'root' : 'worktree',
        baseRef: talk ? null : 'main',
        providerId: 'demo',
        controls: {},
        firstMessage: `${title}${said === undefined ? '' : `. Look at its ${said} first.`}`,
        attachments: [],
      });
      const { id } = thread;
      await until(() => {
        const now = threads.get(id);
        const place = places.get(id);
        return (
          now?.state === 'idle' &&
          now.preview !== null &&
          place?.state === 'ready' &&
          (talk || place.branch !== null)
        );
      }, title);
      await client.call('sessions.updateThread', {
        id,
        title,
        controls: null,
        cwd: null,
        archived: null,
        unread: null,
      });
      const folder = places.get(id)?.folder ?? root;
      const branch = places.get(id)?.branch ?? 'main';
      const file = `src/${title
        .toLowerCase()
        .replace(/[^a-z]+/g, '-')
        .slice(0, 24)}.ts`;
      if (state === 'folder') box.write(root, 'src/app.ts', "export const name = 'tienda';\n");
      if (state === 'broken')
        box.write(folder, 'src/report.ts', '// BROKEN\nexport const n = 1;\n');
      if (!talk && state !== 'failed') {
        box.write(
          folder,
          file,
          Array.from({ length: 24 }, (_, at) => `export const v${at} = ${at};`).join('\n'),
        );
      }
      // The project's checks run only where its packages are.
      if (!talk) mkdirSync(join(folder, 'node_modules'), { recursive: true });
      if (state === 'broken' || state === 'folder' || state === 'committed') {
        // A turn that ends over changed files: it is measured, and the project's checks run.
        await client.call('sessions.send', {
          threadId: id,
          text: 'typeerror',
          attachments: [],
          whenBusy: 'queue',
        });
        await until(() => threads.get(id)?.state === 'running', `${title}: again`);
        await until(() => threads.get(id)?.state === 'idle', `${title}: at rest`);
      }
      if (state === 'failed') {
        await client.call('sessions.send', {
          threadId: id,
          text: 'fail',
          attachments: [],
          whenBusy: 'queue',
        });
        await until(() => threads.get(id)?.state === 'failed', `${title}: failed`);
      }
      if (state === 'committed' || state === 'pull') {
        box.git(folder, 'add', '--all');
        box.git(folder, 'commit', '--quiet', '-m', title);
      }
      if (state === 'merged') await client.call('work.merge', { threadId: id });
      if (state === 'pull') {
        box.git(folder, 'push', '--quiet', '-u', 'origin', branch);
        const sha = box.git(folder, 'rev-parse', 'HEAD');
        const numbered = told.pulls.filter((entry) => entry.name === name).length + 1;
        told.pulls.push({ name, branch, sha, title, state: pull ?? 'ready' });
        await client.call('hosting.link', {
          threadId: id,
          repo: { host: 'github', owner: 'acme', name },
          number: numbered,
        });
      }
      await client.call('code.recountChanges', { threadId: id });
      say(`seeded  ${name}: ${title}`);
    }
  }
  // The checks of the last turns end before the host stops.
  await new Promise((done) => setTimeout(done, 4000));
  await kernel.stop();
  setDriverLoadersForTests(null);
  await vite.close();
}

if (!existsSync(join(kept, 'told.json'))) {
  if (existsSync(kept)) removeDir(kept);
  if (existsSync(world)) removeDir(world);
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(
    config,
    '[user]\n\tname = Test Person\n\temail = person@example.invalid\n[core]\n\tautocrlf = false\n\tfsmonitor = false\n[gc]\n\tauto = 0\n[protocol "file"]\n\tallow = always\n',
  );
  await seed();
  writeFileSync(join(world, 'told.json'), JSON.stringify(told));
  cpSync(world, kept, { recursive: true });
} else {
  if (existsSync(world)) removeDir(world);
  cpSync(kept, world, { recursive: true });
}
if (values['seed-only']) {
  await fake.close();
  process.exit(0);
}
tellHost(JSON.parse(readFileSync(join(world, 'told.json'), 'utf8')) as Told);
fake.addIssue('acme', 'storefront', {
  title: 'The coupon field loses its text',
  body: 'Type a code, change the address, and it is gone.',
});
fake.addIssue('acme', 'storefront', { title: 'Prices without tax for companies', body: '' });
fake.addIssue('acme', 'storefront', {
  title: 'The footer overlaps the cart on small phones',
  body: 'Seen at 360 px wide.',
});
fake.addIssue('acme', 'storefront', { title: 'Remember the last size a person chose', body: '' });

// ------------------------------------------------------------------ the app

const { boardStrings } = await import('../src/renderer/features/code/board/strings.ts');
const { codeStrings } = await import('../src/renderer/features/code/strings.ts');
const { listStrings } = await import('../src/renderer/features/code/list/strings.ts');
const { shipStrings } = await import('../src/renderer/features/ship/strings.ts');
const { threadStrings } = await import('../src/renderer/features/thread/strings.ts');
const words = threadStrings[LANGUAGE];
const b = boardStrings[LANGUAGE];
const ship = shipStrings[LANGUAGE];
const c = codeStrings[LANGUAGE];
const l = listStrings[LANGUAGE];

const { app, page } = await launchApp({
  dataDir,
  env,
  settings: {
    'appearance.theme': values.theme === 'light' ? 'light' : 'dark',
    'appearance.material': 'translucent',
    'appearance.accent': 'custom',
    'appearance.accentColor': '#e07a3f',
    'appearance.textSize': Number(values.text),
    'general.language': LANGUAGE,
    'workspace.panelOpen': false,
  },
});
const problems: string[] = [];
page.on('pageerror', (error) => problems.push(String(error)));
page.on('console', (message) => {
  if (message.type() === 'error' && !message.text().includes('Content Security Policy')) {
    problems.push(message.text());
  }
});

let shots = 0;
async function shot(name: string, wait = 500): Promise<void> {
  await page.waitForTimeout(wait);
  shots += 1;
  const file = join(OUT, `${String(shots).padStart(2, '0')}-${name}.png`);
  // The window as the screen shows it, its material included.
  const png = await app.evaluate(async ({ BrowserWindow, desktopCapturer }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win === undefined) return null;
    const [width = 0, height = 0] = win.getContentSize();
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width, height },
    });
    const handle = win.getMediaSourceId().split(':')[1];
    const source = sources.find((entry) => entry.id.split(':')[1] === handle);
    return source === undefined || source.thumbnail.isEmpty()
      ? null
      : source.thumbnail.toPNG().toString('base64');
  });
  if (png === null) await page.screenshot({ path: file });
  else writeFileSync(file, Buffer.from(png, 'base64'));
  say(`  shot  ${file}`);
}

async function act(name: string, work: (page: Page) => Promise<void>): Promise<void> {
  if (!ACTS.has(name)) return;
  try {
    await work(page);
    say(`ok    ${name}`);
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    problems.push(`${name}: ${why}`);
    say(`FAIL  ${name}: ${why}`);
    await shot(`stopped-${name}`).catch(() => undefined);
    await page.keyboard.press('Escape');
  }
}

const row = (title: string) => page.locator('.board-item', { hasText: title });
const composer = () => page.locator('.code-main [role="textbox"]').first();
const openBoard = async (): Promise<void> => {
  await page.keyboard.press('Alt+0');
  await page.locator('.board-grid').waitFor({ timeout: 20_000 });
};
async function pickProject(name: string): Promise<void> {
  await page.keyboard.press('Control+n');
  await page.locator('[data-control="project"]').click();
  await page.getByRole('menuitemradio', { name, exact: true }).click();
  await page.waitForTimeout(600);
}
async function sendIn(project: string, text: string): Promise<void> {
  await pickProject(project);
  await composer().click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1200);
}

try {
  await app.evaluate(
    ({ BrowserWindow }, [width, height]) => {
      const win = BrowserWindow.getAllWindows()[0];
      win?.unmaximize();
      win?.setBounds({ x: 0, y: 0, width: width as number, height: height as number });
    },
    [WIDTH, HEIGHT],
  );
  await page.waitForTimeout(800);

  await act('board', async () => {
    await openBoard();
    await page.waitForTimeout(3000);
    await shot('before-connecting');
    // The code host is asked for where it is needed: the first pull request.
    await row('Redirect to the cart')
      .getByRole('button', { name: b.openPull, exact: true })
      .click();
    await page.waitForSelector('#ship-token', { timeout: 15_000 });
    await shot('connect');
    await page.fill('#ship-token', TOKEN);
    await page.press('#ship-token', 'Enter');
    await page.waitForSelector('#ship-token', { state: 'detached', timeout: 20_000 });
    await page.waitForTimeout(1500);
    await shot('opening-its-pull-request', 100);
    await page
      .locator('.board-item[data-need="pullChecks"]', { hasText: 'Search by brand' })
      .waitFor({ timeout: 60_000 });
    await page.waitForTimeout(5000);
    // Three threads that work or ask, started where they are started from every day.
    await sendIn('api-gateway', 'approve the new limits and say what changed');
    await sendIn('design-system', 'question about the ring');
    await sendIn('mobile-app', 'slow walk through the sync code');
    await openBoard();
    await page.mouse.move(2, 2);
    await shot('everything', 2500);
    await row('Totals with two tax rates').hover();
    await shot('a-line-under-the-pointer', 300);
    await page.locator('.board-ask').waitFor({ timeout: 10_000 });
    await page.locator('.board-ask .th-request').screenshot({ path: join(OUT, 'ask.png') });
    await page
      .locator('.board-ask button', { hasText: /^(Allow|Yes|Accept)/ })
      .first()
      .click();
    await shot('the-next-question-opens', 1200);
    await row('Search by brand')
      .getByRole('button', { name: ship.fixWithAgent, exact: true })
      .click();
    await shot('checks-sent-to-the-agent', 2500);
    await row('Discounts per line').getByRole('button', { name: ship.merge, exact: true }).click();
    await shot('merge-asks');
    await page.getByRole('alertdialog').getByRole('button').last().click();
    await page.waitForTimeout(6000);
    await shot('merged');
  });

  await act('list', async () => {
    await pickProject('storefront');
    await composer().click();
    const tasks = [
      'slow pass over the product page',
      'slow pass over the search page',
      'slow pass over the account page',
      'question about the empty cart',
      'Write the release notes',
    ];
    for (const [at, task] of tasks.entries()) {
      if (at > 0) await page.keyboard.press('Shift+Enter');
      await page.keyboard.type(task);
    }
    await shot('a-list-is-offered');
    await page.locator('[data-control="list"]').click();
    await shot('a-list-is-on');
    await page.locator('[data-control="together"]').click();
    await shot('how-many-at-a-time');
    await page.keyboard.press('Escape');
    await composer().click();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.locator('.board-grid').waitFor({ timeout: 20_000 });
    await page.mouse.move(2, 2);
    await shot('the-list-at-work', 4000);
    await pickProject('storefront');
    await page.locator('[data-control="issues"]').click();
    await page.locator('.code-issue').first().waitFor({ timeout: 15_000 });
    await page.locator('.code-issue').nth(0).click();
    await page.locator('.code-issue').nth(2).click();
    await shot('issues');
    await page.keyboard.press('Escape');
  });

  await act('merge', async () => {
    await openBoard();
    await page.waitForTimeout(1500);
    await row('Totals with two tax rates')
      .getByRole('button', { name: b.mergeInto('main') })
      .click();
    await page.locator('.ui-toast', { hasText: b.merged('main') }).waitFor({ timeout: 60_000 });
    await shot('merged-into-main', 600);
    // The toast says it for a few seconds; its line keeps the way back all day.
    await row('Totals with two tax rates').getByRole('button', { name: b.undoMerge }).click();
    await page
      .locator('.ui-toast', { hasText: b.mergeUndone('main') })
      .waitFor({ timeout: 30_000 });
    await shot('taken-back', 800);
    // Both sides change the same line: nothing moves, and the agent is offered.
    const root = join(box.dir, 'invoices');
    box.write(root, 'src/totals-with-two-tax-rate.ts', 'export const other = 1;\n');
    box.git(root, 'add', '--all');
    box.git(root, 'commit', '--quiet', '-m', 'Another idea');
    await row('Totals with two tax rates')
      .getByRole('button', { name: b.mergeInto('main') })
      .click();
    await page.getByRole('alertdialog').waitFor({ timeout: 30_000 });
    await shot('it-conflicts');
    await page.keyboard.press('Escape');
    await row('Totals with two tax rates').locator('.board-hit').click();
    await page.locator('[data-ship="head"] .ui-btn').first().waitFor({ timeout: 40_000 });
    await shot('the-thread-header', 1500);
    // The key goes to what waits; once it is answered, the next one is named over the box.
    await page.keyboard.press('Alt+n');
    await shot('next-that-waits', 2000);
    await page.locator('.th-stage .th-request').getByText('Gray', { exact: true }).click();
    await page
      .locator('.th-stage .th-request')
      .getByRole('button', { name: words.sendAnswer })
      .click();
    await page.locator('[data-control="next"]').waitFor({ timeout: 20_000 });
    await shot('answered-and-who-is-next', 800);
    await page.keyboard.press('Alt+n');
    await shot('the-one-after', 1500);
  });

  await act('base', async () => {
    const other = join(box.dir, 'elsewhere');
    box.git(box.dir, 'clone', '--quiet', join(box.dir, 'remotes/acme/storefront.git'), other);
    for (const name of ['one', 'two', 'three']) {
      box.write(other, `${name}.txt`, `${name}\n`);
      box.git(other, 'add', '--all');
      box.git(other, 'commit', '--quiet', '-m', name);
    }
    box.git(other, 'push', '--quiet');
    box.git(join(box.dir, 'storefront'), 'fetch', '--quiet');
    await openBoard();
    await pickProject('storefront');
    const behind = page.locator('[data-control="behind"]');
    await behind.waitFor({ timeout: 15_000 });
    await shot('the-base-is-behind');
    await behind.click();
    await behind.waitFor({ state: 'detached', timeout: 30_000 });
    await shot('the-base-is-current', 600);
    say(`main now at: ${box.git(join(box.dir, 'storefront'), 'log', '-1', '--format=%s', 'main')}`);
  });

  await act('find', async () => {
    await page.keyboard.press('Control+Shift+f');
    await page.keyboard.type('configuration');
    await page.locator('.code-found').first().waitFor({ timeout: 15_000 });
    await shot('words-in-conversations');
    await page.locator('.code-found').first().click();
    await page.locator('.code-find').waitFor({ timeout: 15_000 });
    await shot('found-in-the-conversation', 1500);
    await page.locator('.code-find input').fill('point');
    await shot('several-matches', 1200);
    await page.keyboard.press('Enter');
    await shot('the-next-match', 700);
    await page.keyboard.press('Escape');
    await shot('found-closed', 400);
  });
} finally {
  if (problems.length > 0) say(`\nPROBLEMS\n${problems.join('\n')}`);
  // Straight out: two of its threads wait for an answer, and a quit would ask first, in a box of
  // the system that nobody answers here.
  const host = await hostPid(app).catch(() => undefined);
  await app.evaluate(({ app: electron }) => electron.exit(0)).catch(() => undefined);
  await untilGone(host);
  await fake.close();
  if (values.keep) say(`kept  ${world}`);
  else removeDir(world);
}
void c;
void l;
process.exit(problems.length > 0 ? 1 : 0);
