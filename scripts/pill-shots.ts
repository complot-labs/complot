/**
 * The message pill in the real built app, with the scripted tool standing in for Claude Code
 * and a real conversation behind it: the whole window and the pill near, for every state it has.
 * The first look is the owner's (1920 × 1032, dark, Translucent, a warm accent with the
 * background in the accent); `solid` is the same in the solid window, `light` in the light
 * mode, `plain` with the material off (the solid window, no glass).
 *
 * Each scene writes `<look>-<scene>.png` (the window as the screen shows it), `…-near.png` (the
 * pill and the row under it, pixel for pixel) and `…-near3x.png` (the same, each pixel three
 * wide, to look closely). The repository it works in and the app's data are throwaway folders
 * under `--work`.
 *
 *   node scripts/pill-shots.ts --out <folder> --work <folder> [--looks owner,solid,light,plain]
 *                              [--only conv-rest,conv-focus-text] [--no-build]
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildApp, hostPid, launchApp, untilGone } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    work: { type: 'string' },
    looks: { type: 'string', default: 'owner,solid,light' },
    only: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
  },
});
if (values.out === undefined || values.work === undefined) {
  process.stderr.write('Missing --out <folder> or --work <folder>\n');
  process.exit(2);
}
const out = resolve(values.out);
const work = resolve(values.work, `pill-${Date.now().toString(36)}`);
const only = values.only?.split(',');
mkdirSync(out, { recursive: true });
mkdirSync(work, { recursive: true });
if (!values['no-build']) buildApp();

const W = 1920;
const H = 1032;
const say = (line: string): void => void process.stdout.write(`${line}\n`);

const LOOKS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  owner: { 'appearance.theme': 'dark', 'appearance.material': 'translucent' },
  solid: { 'appearance.theme': 'dark', 'appearance.material': 'solid' },
  light: { 'appearance.theme': 'light', 'appearance.material': 'translucent' },
  plain: { 'appearance.theme': 'dark', 'appearance.material': 'solid', 'appearance.glass': false },
};

// A small project in a repository of its own.
const gitConfig = join(work, 'gitconfig');
writeFileSync(
  gitConfig,
  '[user]\n\tname = Test Person\n\temail = person@example.invalid\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n\tfsmonitor = false\n[gc]\n\tauto = 0\n',
);
const gitEnv = {
  GIT_CONFIG_GLOBAL: gitConfig,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
};
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    env: { ...process.env, ...gitEnv },
    encoding: 'utf8',
    windowsHide: true,
  });

function makeRepo(name: string): string {
  const repo = join(work, name);
  mkdirSync(join(repo, 'src'), { recursive: true });
  git(repo, 'init', '--quiet', '--initial-branch=main');
  writeFileSync(join(repo, 'README.md'), '# Orchard\n\nA small shop for a fruit stand.\n');
  writeFileSync(
    join(repo, 'src', 'cart.ts'),
    'export const total = (prices: number[]): number => prices.reduce((a, b) => a + b, 0);\n',
  );
  git(repo, 'add', '--all');
  git(repo, 'commit', '--quiet', '-m', 'Initial commit');
  return repo;
}

/** A picture's pixels made `k` times as wide and as tall, none of them smoothed. */
const ENLARGE = `async (base64, k) => {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  const canvas = new OffscreenCanvas(bitmap.width * k, bitmap.height * k);
  const context = canvas.getContext('2d');
  context.imageSmoothingEnabled = false;
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  const buffer = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let at = 0; at < buffer.length; at += 0x8000) {
    binary += String.fromCharCode(...buffer.subarray(at, at + 0x8000));
  }
  return btoa(binary);
}`;

/** A picture to attach: a small chart drawn on a canvas, pasted into the box. */
const PASTE_PICTURE = `(async () => {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 200;
  const context = canvas.getContext('2d');
  context.fillStyle = 'white';
  context.fillRect(0, 0, 320, 200);
  context.fillStyle = 'teal';
  [60, 110, 80, 150, 120].forEach((height, index) => {
    context.fillRect(30 + index * 56, 180 - height, 36, height);
  });
  const blob = await new Promise((done) => canvas.toBlob(done, 'image/png'));
  const data = new DataTransfer();
  data.items.add(new File([blob], 'sales.png', { type: 'image/png' }));
  document
    .querySelector('.code-main [role="textbox"]')
    .dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
})()`;

for (const look of values.looks.split(',')) {
  const settings = LOOKS[look];
  if (settings === undefined) throw new Error(`unknown look "${look}"`);
  const repo = makeRepo(`orchard-${look}`);
  const dataDir = join(work, `data-${look}`);
  mkdirSync(dataDir, { recursive: true });
  const { app, page } = await launchApp({
    dataDir,
    settings: {
      'general.language': 'en',
      'appearance.accent': 'custom',
      'appearance.accentColor': '#e07a3f',
      'appearance.backdropColor': 'accent',
      'voice.enabled': true,
      ...settings,
    },
    env: {
      ...gitEnv,
      COMPLOT_PROVIDERS: 'claude',
      COMPLOT_TEST_STAND_INS: JSON.stringify({ claude: { name: 'Claude Code' } }),
      // A long answer that is still being written when its picture is taken.
      COMPLOT_TEST_DEMO_PACE_MS: '60',
    },
  });
  const pid = await hostPid(app);
  page.setDefaultTimeout(20_000);
  page.on('pageerror', (error) => say(`  [page error] ${error.message}`));

  const editor = page.locator('.code-main [role="textbox"]');
  const wanted = (scene: string): boolean => only === undefined || only.includes(scene);

  /** The window as the screen shows it. */
  const windowShot = async (name: string): Promise<void> => {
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
    const file = join(out, `${name}.png`);
    if (png === null) await page.screenshot({ path: file });
    else writeFileSync(file, Buffer.from(png, 'base64'));
  };

  /** The pill and the row under it, with room for its shadow: as drawn, and three times as large. */
  const nearShot = async (name: string, selector: string): Promise<void> => {
    const box = await page.locator(selector).first().boundingBox();
    if (box === null) throw new Error(`nothing at ${selector}`);
    const clip = {
      x: Math.max(0, Math.round(box.x) - 28),
      y: Math.max(0, Math.round(box.y) - 28),
      width: Math.round(box.width) + 56,
      height: Math.round(box.height) + 52,
    };
    const near = await page.screenshot({ clip, path: join(out, `${name}-near.png`) });
    const large = (await page.evaluate(
      `(${ENLARGE})(${JSON.stringify(near.toString('base64'))}, 3)`,
    )) as string;
    writeFileSync(join(out, `${name}-near3x.png`), Buffer.from(large, 'base64'));
  };

  const shoot = async (scene: string, selector = '.code-main .composer'): Promise<void> => {
    await page.waitForTimeout(450);
    await page.evaluate(
      () =>
        new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null)))),
    );
    await windowShot(`${look}-${scene}`);
    await nearShot(`${look}-${scene}`, selector);
    say(`picture ${look}-${scene}`);
  };

  const away = (): Promise<void> => page.mouse.move(W - 40, 300);
  const blur = (): Promise<void> =>
    page.evaluate(() => {
      const active = document.activeElement;
      if (active instanceof HTMLElement) active.blur();
    });
  const clear = async (): Promise<void> => {
    await editor.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.press('Backspace');
  };
  const footers = (): Promise<number> =>
    page.evaluate(() => document.querySelectorAll('.code-main .th-footer').length);
  const sendWait = async (text: string): Promise<void> => {
    const before = await footers();
    await editor.click();
    await page.keyboard.insertText(text);
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      (count) => document.querySelectorAll('.code-main .th-footer').length > count,
      before,
      { timeout: 90_000 },
    );
    await page.waitForTimeout(600);
  };
  const failed: string[] = [];
  const scene = async (name: string, body: () => Promise<void>): Promise<void> => {
    if (!wanted(name)) return;
    try {
      await body();
    } catch (error) {
      failed.push(name);
      say(`FAILED ${look}-${name}: ${String(error).split('\n')[0]}`);
      await page.keyboard.press('Escape').catch(() => undefined);
    }
  };

  try {
    await app.evaluate(
      ({ BrowserWindow }, size) => {
        const win = BrowserWindow.getAllWindows()[0];
        win?.unmaximize();
        win?.setBounds({ x: 0, y: 0, width: size.W, height: size.H });
        win?.show();
        win?.focus();
      },
      { W, H },
    );
    // A picture of a focused box needs a page that counts as focused whatever is in front.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as never;
    }, repo);
    await page.locator('.code-side').waitFor();
    await page.locator('.code-side').getByRole('button', { name: 'Add project' }).first().click();
    await editor.waitFor();
    await page.waitForTimeout(1500);
    say(
      `${look}: viewport ${JSON.stringify(await page.evaluate(() => [innerWidth, innerHeight]))}`,
    );

    // ── A new thread ──────────────────────────────────────────────────────
    await scene('new-rest', async () => {
      await blur();
      await away();
      await shoot('new-rest');
    });
    await scene('new-focus-text', async () => {
      await editor.click();
      await page.keyboard.insertText('Add a discount line to the cart');
      await away();
      await shoot('new-focus-text');
      await clear();
    });

    // ── A conversation ────────────────────────────────────────────────────
    await sendWait('Explain how the cart total is computed, with a short example');
    await sendWait('tools: tidy the README and check the cart module');
    await sendWait('And what would you change first?');

    await scene('conv-rest', async () => {
      await blur();
      await away();
      await shoot('conv-rest');
      // How the line is shared: what each part takes, and what the model's group could still take.
      const room = await page.evaluate(() => {
        const wide = (selector: string): number =>
          Math.round(
            document.querySelector(`.code-main .composer ${selector}`)?.getBoundingClientRect()
              .width ?? 0,
          );
        return {
          pill: wide('.composer-card'),
          add: wide('.composer-add'),
          text: wide('.composer-editor'),
          model: wide('.composer-foot'),
          end: wide('.composer-right'),
        };
      });
      say(`${look}: the line's shares ${JSON.stringify(room)}`);
    });
    await scene('conv-hover', async () => {
      await blur();
      const box = await editor.boundingBox();
      if (box === null) throw new Error('no editor');
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await shoot('conv-hover');
      await away();
    });
    await scene('conv-hover-control', async () => {
      await blur();
      await page.locator('.code-main .composer [data-control="model"]').hover();
      await shoot('conv-hover-control');
      await away();
    });
    await scene('conv-focus', async () => {
      await editor.click();
      await away();
      await shoot('conv-focus');
    });
    await scene('conv-focus-text', async () => {
      await editor.click();
      await page.keyboard.insertText('Apply discounts before tax, then round once');
      await away();
      await shoot('conv-focus-text');
      await clear();
    });
    await scene('conv-three-lines', async () => {
      await editor.click();
      await page.keyboard.insertText('Apply discounts before tax, then round once,');
      await page.keyboard.press('Shift+Enter');
      await page.keyboard.insertText('keep the totals in cents everywhere,');
      await page.keyboard.press('Shift+Enter');
      await page.keyboard.insertText('and add a test for an empty cart.');
      await away();
      await shoot('conv-three-lines');
      await clear();
    });
    await scene('conv-attachment', async () => {
      await editor.click();
      await page.evaluate(PASTE_PICTURE);
      await page.locator('.code-main .composer-chip').first().waitFor();
      await page.keyboard.insertText('What is wrong in this chart?');
      await away();
      await shoot('conv-attachment');
      await clear();
    });
    await scene('conv-working', async () => {
      await editor.click();
      await page.keyboard.insertText('slow: walk me through the checkout, line by line');
      await page.keyboard.press('Enter');
      await page.locator('.code-main .composer [data-control="stop"]').waitFor();
      await page.waitForTimeout(2500);
      await blur();
      await away();
      await shoot('conv-working');
      // Something typed while the turn runs: Send comes back, as the choice to wait or to join.
      await editor.click();
      await page.keyboard.insertText('Skip the tax part');
      await away();
      await shoot('conv-working-text');
      await clear();
      // The answer may have ended by itself by now.
      await page
        .locator('.code-main .composer [data-control="stop"]')
        .click({ timeout: 3000 })
        .catch(() => undefined);
      await page.waitForTimeout(1500);
    });

    // ── What the pill's controls open, beside the pill ─────────────────────
    await scene('menus', async () => {
      const beside = async (name: string, control: string): Promise<void> => {
        await page.locator(`.code-main .composer [data-control="${control}"]`).click();
        await page.waitForTimeout(600);
        await away();
        await page.waitForTimeout(300);
        await windowShot(`${look}-${name}`);
        const box = await page.locator('.code-main .composer').boundingBox();
        if (box === null) throw new Error('no pill');
        const top = Math.max(0, Math.round(box.y) - 470);
        await page.screenshot({
          path: join(out, `${look}-${name}-near.png`),
          clip: {
            x: Math.max(0, Math.round(box.x) - 28),
            y: top,
            width: Math.round(box.width) + 56,
            height: Math.round(box.y + box.height) - top + 24,
          },
        });
        say(`picture ${look}-${name}`);
        await page.keyboard.press('Escape');
        await page.waitForTimeout(300);
      };
      await beside('menu-model', 'model');
      await beside('menu-add', 'add');
    });

    // ── An agent's conversation: the same pill without the foot ───────────
    await scene('agents', async () => {
      await page.keyboard.press('Control+2');
      await page.locator('[data-action="new-agent"]').first().waitFor();
      await page.locator('[data-action="new-agent"]').first().click();
      const form = page.locator('[data-form="create-agent"]');
      await form.waitFor();
      await form.getByLabel('Name', { exact: true }).fill('Writer');
      await form.getByLabel('Role', { exact: true }).fill('Writes the release notes');
      await form.getByLabel('Instructions').fill('You are Writer. Be brief.');
      await form.locator('[data-action="create"]').click();
      await page.waitForSelector('.ag-head-name:has-text("Writer")');
      await page.waitForSelector('.ag-room[data-busy]', { state: 'detached', timeout: 90_000 });
      const field = page.locator('.ag-room .composer-editor');
      await field.click();
      await page.keyboard.insertText('tools: draft the notes for this week');
      await page.keyboard.press('Enter');
      await page.waitForSelector('.ag-room[data-busy]', { timeout: 15_000 }).catch(() => undefined);
      await page.waitForSelector('.ag-room[data-busy]', { state: 'detached', timeout: 90_000 });
      await page.waitForTimeout(800);
      await blur();
      await away();
      await shoot('agents-rest', '.ag-room .composer');
      await field.click();
      await page.keyboard.insertText('Make the second point shorter');
      await away();
      await shoot('agents-focus-text', '.ag-room .composer');
      await page.keyboard.press('Control+a');
      await page.keyboard.press('Backspace');
      await page.keyboard.press('Control+1');
    });

    // ── The states a conversation rarely holds still for, on the page of fixtures ──
    await scene('states', async () => {
      await page.evaluate("window.location.hash = '#/dev/composer'");
      await page.locator('[data-specimen="live"] .composer-editor').waitFor();
      const specimen = (id: string): string => `[data-specimen="${id}"] .composer`;
      const show = async (id: string): Promise<void> => {
        await blur();
        await page
          .locator(`[data-specimen="${id}"]`)
          .evaluate((element) => element.scrollIntoView({ block: 'center' }));
        await away();
        await page.waitForTimeout(350);
      };
      for (const id of ['running-text', 'recording', 'signed-out', 'long', 'unrestricted']) {
        await show(id);
        await nearShot(`${look}-state-${id}`, specimen(id));
        say(`picture ${look}-state-${id}`);
      }
      // A send on its way: the ember with the working mark, for a second and a half.
      await show('sending');
      await page.locator('[data-specimen="sending"] [data-control="send"]').click();
      await away();
      await page.waitForTimeout(300);
      await nearShot(`${look}-state-sending`, specimen('sending'));
      say(`picture ${look}-state-sending`);
      // A file held over the pill.
      await show('live');
      await page.evaluate(() => {
        const card = document.querySelector('[data-specimen="live"] .composer-card');
        const data = new DataTransfer();
        data.items.add(new File(['x'], 'notes.txt', { type: 'text/plain' }));
        card?.dispatchEvent(
          new DragEvent('dragenter', { dataTransfer: data, bubbles: true, cancelable: true }),
        );
        card?.dispatchEvent(
          new DragEvent('dragover', { dataTransfer: data, bubbles: true, cancelable: true }),
        );
      });
      await page.waitForTimeout(300);
      await nearShot(`${look}-state-drop`, specimen('live'));
      say(`picture ${look}-state-drop`);
    });
  } finally {
    await app.close().catch(() => undefined);
    await untilGone(pid);
  }
  say(`${look}: done${failed.length > 0 ? `, failed: ${failed.join(', ')}` : ''}`);
}
say(`pictures in ${out}; scratch in ${work}`);
