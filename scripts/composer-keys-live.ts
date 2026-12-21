/**
 * No key typed after Send is lost, seen in the real built app with the scripted tool. The keys
 * are real window messages posted to the app's own window (`lib/post-keys.ts`), never typed on
 * the screen.
 *
 * Each round opens a new thread, sends its first message with Enter, and at once posts 140 keys
 * of one letter, one every 40 ms, while the new thread gets its identity and its turn runs; then
 * a later message in the same thread, and 140 keys again. For every round it says how many keys
 * the message box heard and how many it holds, and every moment the box held fewer of them than
 * a moment before: when (from the send), from how many to how many, whether it was still the
 * same element, and whether the thread had opened by then.
 *
 *   node scripts/composer-keys-live.ts --work <scratch dir> [--rounds 10] [--no-build]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildApp, hostPid, launchApp, ROOT, untilGone } from './lib/app.ts';
import { KeyPoster, windowHandle } from './lib/post-keys.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    work: { type: 'string' },
    rounds: { type: 'string', default: '10' },
    'no-build': { type: 'boolean', default: false },
  },
});
if (values.work === undefined) throw new Error('--work names the scratch folder');
const rounds = Number(values.rounds);
const say = (text: string): void => void process.stdout.write(`${text}\n`);
if (!values['no-build']) buildApp();

const work = resolve(values.work, `composer-keys-${Date.now().toString(36)}`);
const project = join(work, 'shop');
mkdirSync(project, { recursive: true });
writeFileSync(join(project, 'README.md'), '# Shop\n');

const KEYS = 140;
const EVERY_MS = 40;
const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

interface Watch {
  readonly heard: number;
  readonly held: number;
  /** Each moment the box held fewer of the letter than just before. */
  readonly drops: readonly {
    readonly at: number;
    readonly from: number;
    readonly to: number;
    readonly sameBox: boolean;
    readonly threadOpen: boolean;
  }[];
  /** When the sent message showed in the thread, from the send. */
  readonly openedAt: number | null;
}

const results: { first: Watch[]; later: Watch[] } = { first: [], later: [] };
const { app, page } = await launchApp({
  dataDir: join(ROOT, '.tmp', `composer-keys-${Date.now().toString(36)}`),
  settings: { 'workspace.section': 'code', 'general.language': 'en' },
});
const pid = await hostPid(app);
let poster: KeyPoster | null = null;
try {
  const composer = page.locator('.code-main [role="textbox"]');
  const until = async (check: () => Promise<boolean>, ms: number, what: string) => {
    const end = Date.now() + ms;
    while (!(await check())) {
      if (Date.now() > end) throw new Error(`timed out: ${what}`);
      await page.waitForTimeout(25);
    }
  };
  const inFront = () =>
    app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isFocused() ?? false);

  poster = new KeyPoster(await windowHandle(app));
  say(`poster ${await poster.ready()}`);
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as never;
  }, project);
  await page.getByRole('button', { name: 'Add project' }).first().click();
  await composer.waitFor();

  /** Sends `message` with Enter and posts the keys at once; what the box heard and held. */
  const round = async (message: string, char: string, firstOfThread: boolean): Promise<Watch> => {
    await composer.click();
    await page.keyboard.type(message);
    if (!(await inFront())) throw new Error("the app's window is not in front");
    const users = await page.locator('.code-main .th-user').count();
    // Every key the page hears aimed at the box, and every change of how many the box holds.
    await page.evaluate(
      ([c, usersBefore]) => {
        const g = window as unknown as { __watch: Record<string, unknown> };
        const t0 = { at: 0 };
        let heard = 0;
        let last = 0;
        let first: Element | null = null;
        let openedAt: number | null = null;
        const drops: {
          at: number;
          from: number;
          to: number;
          sameBox: boolean;
          threadOpen: boolean;
        }[] = [];
        const count = (): number => {
          const box = document.querySelector('.code-main [role="textbox"]');
          return (box?.textContent ?? '').split(c).length - 1;
        };
        const observer = new MutationObserver(() => {
          const now = performance.now() - t0.at;
          if (
            openedAt === null &&
            document.querySelectorAll('.code-main .th-user').length > usersBefore
          ) {
            openedAt = now;
          }
          const n = count();
          if (n < last) {
            const box = document.querySelector('.code-main [role="textbox"]');
            drops.push({
              at: Math.round(now),
              from: last,
              to: n,
              sameBox: box === first,
              threadOpen: openedAt !== null,
            });
          }
          last = n;
        });
        observer.observe(document.body, { subtree: true, childList: true, characterData: true });
        window.addEventListener(
          'keydown',
          (event) => {
            if (event.key === 'Enter' && t0.at === 0) {
              t0.at = performance.now();
              first = document.querySelector('.code-main [role="textbox"]');
            }
          },
          true,
        );
        window.addEventListener(
          'keypress',
          (event) => {
            if (event.key !== c) return;
            if ((event.target as HTMLElement).closest?.('.code-main [role="textbox"]')) heard += 1;
          },
          true,
        );
        g.__watch = {
          read: () => {
            observer.disconnect();
            return { heard, held: count(), drops, openedAt };
          },
        };
      },
      [char, users] as const,
    );
    await page.keyboard.press('Enter');
    // The keys start as the message leaves: right after Enter, while the box empties.
    await poster?.type(char, KEYS, EVERY_MS);
    await page.waitForTimeout(600);
    if (firstOfThread) {
      await until(
        async () => (await page.locator('.code-main .th-user').count()) > users,
        20_000,
        'the thread opens',
      );
    }
    const watch = (await page.evaluate(() =>
      (window as unknown as { __watch: { read: () => unknown } }).__watch.read(),
    )) as Watch;
    await page.keyboard.press('Control+A');
    await page.keyboard.press('Backspace');
    // The turn ends before the next message, so every round starts the same way.
    await until(
      async () => (await page.locator('.code-main [data-state="running"]').count()) === 0,
      30_000,
      'the turn ends',
    ).catch(() => undefined);
    return watch;
  };

  for (let index = 0; index < rounds; index += 1) {
    await page.getByRole('button', { name: 'New thread' }).first().click();
    await composer.waitFor();
    const char = LETTERS[index % LETTERS.length] as string;
    const first = await round(`Describe the project, round ${index + 1}`, char, true);
    results.first.push(first);
    say(
      `round ${index + 1} first message: box heard ${first.heard}, holds ${first.held}/${KEYS}; ` +
        `thread opened at ${first.openedAt === null ? '-' : Math.round(first.openedAt)} ms; ` +
        `drops ${JSON.stringify(first.drops)}`,
    );
    const laterChar = LETTERS[(index + 13) % LETTERS.length] as string;
    const later = await round(`And once more, round ${index + 1}`, laterChar, false);
    results.later.push(later);
    say(
      `round ${index + 1} later message: box heard ${later.heard}, holds ${later.held}/${KEYS}; ` +
        `drops ${JSON.stringify(later.drops)}`,
    );
  }
  const whole = (list: Watch[]) => list.filter((entry) => entry.held === KEYS).length;
  say(
    `first messages with every key: ${whole(results.first)}/${rounds}; ` +
      `later messages: ${whole(results.later)}/${rounds}`,
  );
  writeFileSync(join(work, 'results.json'), `${JSON.stringify(results, null, 2)}\n`);
  say(`results: ${join(work, 'results.json')}`);
} finally {
  poster?.stop();
  await app.close().catch(() => undefined);
  await untilGone(pid);
}
