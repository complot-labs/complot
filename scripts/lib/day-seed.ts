import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Contract } from '../../src/shared/contract.ts';
import { ROOT } from './app.ts';

/**
 * A data folder as months of work leave it, for `day-measure.ts`: twenty projects, a hundred
 * threads with conversations (one of them about 500 items long) and eight agents, written by
 * a host started here with the scripted tool. Nothing of anyone's is read.
 */

export interface SeededDay {
  readonly threads: readonly {
    readonly id: string;
    readonly title: string;
    readonly project: number;
    readonly turns: number;
  }[];
  /** The long thread. */
  readonly long: string;
  readonly longTitle: string;
  readonly agents: readonly { readonly id: string; readonly name: string }[];
}

const PROJECTS = [
  'storefront',
  'checkout-api',
  'mobile-app',
  'design-tokens',
  'billing-service',
  'docs-site',
  'admin-panel',
  'search-indexer',
  'notifications',
  'data-pipeline',
  'auth-gateway',
  'image-resizer',
  'landing-page',
  'reports',
  'inventory-sync',
  'customer-support-inbox-and-ticket-router',
  'playground',
  'infra',
  'release-tools',
  'handbook',
] as const;

const TITLES = [
  'Tighten the retry policy of the sync queue',
  'Why does the cache miss on a cold start',
  'Move the settings page to the new form parts and drop the old ones',
  'Flaky upload test',
  'Draft the release notes',
  'Cart total is wrong with two discount codes',
  'Dark mode',
  'Add a rate limit to the public search endpoint',
  'The invoice PDF cuts the last line when the address has four lines',
  'Rename the worker pool',
  'Speed up the product list',
  'Translate the checkout to Spanish',
] as const;

const AGENTS = [
  ['Marta', 'Chief of staff'],
  ['Scout', 'Finds leads and keeps the pipeline'],
  ['Ledger', 'Keeps the books'],
  ['Ivy', 'Watches prices and stock'],
  ['Quill', 'Writes the newsletter and the posts'],
  ['Atlas', 'Research'],
  ['Pixel', 'Looks after the shop’s pictures'],
  ['Otis', 'Inbox and calendar'],
] as const;

/** What the person asks, turn by turn: recorded answers, steps, pictures, short questions. */
const CYCLE = [
  'How is the cart total computed?\nstream history-0',
  'tools: check the tests around the cart',
  'Where does each rule live?\nstream history-1',
  'media: draw the sales chart and a short clip',
  'Make the discount tests independent of the day\nstream history-2',
  'Explain the rounding in a few lines with an example',
] as const;

const asked = (index: number): string => CYCLE[index % CYCLE.length] as string;

const SENTENCES = [
  'I read the first twelve messages and set aside the ones that need an answer today. ',
  'Two of them are about the delivery that is late, so I am looking for its tracking number. ',
  'The supplier wrote again this morning; the new date is Thursday, not Wednesday. ',
  'I moved the invoice to its folder and marked the reminder for the end of the month. ',
  'Three newsletters are out of the way. ',
  'The question from the accountant needs a figure from last quarter, which I am adding up now. ',
];

/** The recordings a day needs beyond the ones `stream-measure.ts` cut: longer answers. */
function recordings(streams: string): void {
  const long = JSON.parse(readFileSync(join(streams, 'long.json'), 'utf8')) as {
    blocks: { kind: string; deltas: [number, string][] }[];
  };
  const pieces = long.blocks.find((block) => block.kind === 'text')?.deltas ?? [];
  const lasts = (pieces.at(-1)?.[0] ?? 0) + 400;
  const longer = Array.from({ length: 6 }, (_, turn) =>
    pieces.map(([ms, piece], index): [number, string] => [
      ms + turn * lasts,
      index === 0 && turn > 0 ? `\n\n${piece}` : piece,
    ]),
  ).flat();
  writeFileSync(
    join(streams, 'longer.json'),
    JSON.stringify({ blocks: [{ kind: 'text', deltas: longer }] }),
  );
  // An agent that goes on working: a sentence now and then, for half an hour.
  const work: [number, string][] = [];
  for (let index = 0; index < 450; index++) {
    work.push([index * 4000, SENTENCES[index % SENTENCES.length] as string]);
  }
  writeFileSync(
    join(streams, 'work.json'),
    JSON.stringify({ blocks: [{ kind: 'text', deltas: work }] }),
  );
}

export interface SeedOptions {
  readonly dataDir: string;
  readonly repos: string;
  readonly streams: string;
  readonly git: (cwd: string, ...args: string[]) => string;
  readonly say: (text: string) => void;
}

export async function seedDay({
  dataDir,
  repos,
  streams,
  git,
  say,
}: SeedOptions): Promise<SeededDay> {
  type Entry = typeof import('./sidebar-entry.ts');
  recordings(streams);
  process.env.COMPLOT_TEST_DEMO_STREAMS = streams;
  process.env.COMPLOT_PROVIDERS = 'demo';
  process.env.COMPLOT_DEMO_DRIVER = '1';
  process.env.COMPLOT_DATA_DIR = dataDir;
  const folders = PROJECTS.map((name) => {
    const path = join(repos, name);
    if (!existsSync(join(path, '.git'))) {
      mkdirSync(join(path, 'src', 'cart'), { recursive: true });
      writeFileSync(join(path, 'README.md'), `# ${name}\n`);
      for (let index = 0; index < 60; index++) {
        writeFileSync(
          join(path, 'src', index % 2 === 0 ? 'cart' : '', `part-${index}.ts`),
          `export const part${index} = (cents: number): number => cents + ${index};\n`,
        );
      }
      git(path, 'init', '--quiet', '--initial-branch=main');
      git(path, 'add', '--all');
      git(path, 'commit', '--quiet', '-m', 'Initial commit');
    }
    return { name, path };
  });
  const { createServer } = await import('vite');
  const vite = await createServer({
    configFile: false,
    logLevel: 'error',
    root: ROOT,
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    const entry = (await vite.ssrLoadModule(join(ROOT, 'scripts/lib/sidebar-entry.ts'))) as Entry;
    entry.setDriverLoadersForTests({
      demo: async () => ({ default: (context) => entry.createDemoDriver(context, { delayMs: 0 }) }),
    });
    const quiet = { debug() {}, info() {}, warn() {}, error() {}, child: () => quiet };
    const kernel = await entry.startKernel({ dataDir, log: quiet });
    try {
      const client = new entry.RpcClient<Contract>({ timeoutMs: 60_000 });
      const [near, far] = entry.createMemoryTransportPair();
      kernel.accept(far, { id: 'window:1', kind: 'window' });
      client.attach(near);
      const settled = async (threadId: string): Promise<void> => {
        for (let tries = 0; tries < 4000; tries++) {
          const thread = await client.call('sessions.thread', { id: threadId });
          if (thread !== null && thread.state === 'idle') return;
          await new Promise((done) => setTimeout(done, 10));
        }
        throw new Error(`thread ${threadId} never rested`);
      };
      const talk = async (threadId: string, from: number, to: number): Promise<void> => {
        for (let index = from; index < to; index++) {
          await client.call('sessions.send', {
            threadId,
            text: asked(index),
            attachments: [],
            whenBusy: 'queue',
          });
          await new Promise((done) => setTimeout(done, 15));
          await settled(threadId);
        }
      };
      const threads: { id: string; title: string; project: number; turns: number }[] = [];
      let long = '';
      const longTitle = 'Rework the cart: totals, discounts, tax and their tests';
      for (const [index, folder] of folders.entries()) {
        const project = await client.call('projects.add', { path: folder.path, name: null });
        // More threads in the projects at the top, as in life; a hundred in all.
        const count = index < 2 ? 12 : index < 8 ? 6 : index < 16 ? 4 : 2;
        for (let number = 0; number < count; number++) {
          const isLong = index === 0 && number === 0;
          const started = await client.call('code.startThread', {
            projectId: project.id,
            workspace: 'root',
            baseRef: null,
            providerId: 'demo',
            controls: {},
            firstMessage: asked(number),
            attachments: [],
          });
          const id = started.thread.id;
          await new Promise((done) => setTimeout(done, 15));
          await settled(id);
          const turns = isLong ? 95 : index < 2 ? 4 : 1;
          await talk(id, 1, turns);
          const title = isLong
            ? longTitle
            : `${TITLES[(index + number) % TITLES.length] ?? ''}${number >= 6 ? ' again' : ''}`;
          await client.call('sessions.updateThread', {
            id,
            title,
            controls: null,
            cwd: null,
            archived: null,
            unread: number % 5 === 1,
          });
          if (isLong) long = id;
          threads.push({ id, title, project: index, turns });
        }
        say(`  ${folder.name}: ${count} threads`);
      }
      const agents: { id: string; name: string }[] = [];
      for (const [index, [name, role]] of AGENTS.entries()) {
        const agent =
          index === 0
            ? await client.call('agents.createPrimary', { providerId: 'demo', controls: {}, name })
            : await client.call('agents.create', {
                name,
                role,
                color: null,
                faceSeed: null,
                instructions: `You are ${name}. ${role}. Be brief.`,
                providerId: 'demo',
                controls: {},
                browserMode: null,
                tools: null,
                folders: [],
              });
        agents.push({ id: agent.id, name });
        for (let turn = 0; turn < (index < 3 ? 14 : 5); turn++) {
          const sent = await client.call('agents.send', {
            agentId: agent.id,
            threadId: null,
            text: asked(turn),
            whenBusy: 'queue',
          });
          await new Promise((done) => setTimeout(done, 15));
          await settled(sent.threadId);
        }
        say(`  ${name}`);
      }
      return { threads, long, longTitle, agents };
    } finally {
      await kernel.stop();
    }
  } finally {
    await vite.close();
  }
}
