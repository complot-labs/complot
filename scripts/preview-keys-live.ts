/**
 * The preview never takes the keyboard, seen in the real built app with the scripted tool. The
 * person's keys are real window messages posted to the app's own window (they go where Windows
 * and Chromium send keys: to whatever holds the keyboard), never typed on the screen, so nothing
 * reaches another program. A scratch project made under `--work` holds a page file:
 *
 *  1. A turn ends; the preview loads the page by itself while keys are being typed: the app keeps
 *     the keyboard right after the load and 3 s later, and every key lands in the message box.
 *     Each key the app's own page hears is counted with where it went, and the first key the
 *     box heard but does not hold is named: a key lost in the box is told apart from one taken.
 *  2. A second turn changes the page; the preview reloads it at the end, keys typed throughout:
 *     the same.
 *  3. A press inside the page (a real mouse message on the page's field): the page takes the
 *     keyboard and the keys typed then land in it. A link pressed in it: the next page keeps it.
 *  4. By hand, from the message box: a new page tab, a press on its address field, an address
 *     and Enter: the page takes the keyboard as it loads, as before.
 *
 *   node scripts/preview-keys-live.ts --work <scratch dir> [--no-build]
 */
import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildApp, hostPid, launchApp, ROOT, untilGone } from './lib/app.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    work: { type: 'string' },
    'no-build': { type: 'boolean', default: false },
  },
});
if (values.work === undefined) throw new Error('--work names the scratch folder');
const say = (text: string): void => void process.stdout.write(`${text}\n`);
if (!values['no-build']) buildApp();

const work = resolve(values.work, `keys-${Date.now().toString(36)}`);
const project = join(work, 'shop');
mkdirSync(project, { recursive: true });
const pageFile = (words: string): string =>
  `<!doctype html><html><head><meta charset="utf-8"><title>Shop</title></head>` +
  `<body><h1>${words}</h1><input id="f" autofocus placeholder="field">` +
  `<p><a id="go" href="next.html">Next page</a></p></body></html>\n`;
writeFileSync(join(project, 'next.html'), pageFile('The next page'));

// A page the person opens by hand (step 4), served beside the run.
const own = createServer((_, response) => {
  response.writeHead(200, { 'content-type': 'text/html' });
  response.end(pageFile('Opened by hand'));
});
await new Promise<void>((done) => own.listen(0, '127.0.0.1', done));
const ownUrl = `http://127.0.0.1:${(own.address() as AddressInfo).port}/`;

/** Posts window messages to one window: keys (WM_CHAR) and presses (WM_LBUTTONDOWN/UP). */
const POSTER = `
Add-Type -Namespace KeysProof -Name Win -MemberDefinition '[DllImport("user32.dll")] public static extern bool PostMessageW(System.IntPtr h, uint m, System.IntPtr w, System.IntPtr l);'
$h = [IntPtr]::new([Int64]$env:PROOF_HWND)
[Console]::Out.WriteLine('ready')
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $p = $line.Split(' ')
  if ($p[0] -eq 'char') {
    $code = [int][char]$p[1]
    for ($i = 0; $i -lt [int]$p[2]; $i++) {
      [void][KeysProof.Win]::PostMessageW($h, 0x0102, [IntPtr]$code, [IntPtr]1)
      Start-Sleep -Milliseconds ([int]$p[3])
    }
  } elseif ($p[0] -eq 'click') {
    $l = [IntPtr](([int]$p[2] -shl 16) -bor [int]$p[1])
    [void][KeysProof.Win]::PostMessageW($h, 0x0200, [IntPtr]0, $l)
    Start-Sleep -Milliseconds 40
    [void][KeysProof.Win]::PostMessageW($h, 0x0201, [IntPtr]1, $l)
    Start-Sleep -Milliseconds 80
    [void][KeysProof.Win]::PostMessageW($h, 0x0202, [IntPtr]0, $l)
  } else { break }
  [Console]::Out.WriteLine("done $($p[0])")
}
`;

class Poster {
  readonly #child: ChildProcessWithoutNullStreams;
  readonly #waiting: ((line: string) => void)[] = [];
  #buffer = '';

  constructor(hwnd: string) {
    this.#child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        Buffer.from(POSTER, 'utf16le').toString('base64'),
      ],
      { env: { ...process.env, PROOF_HWND: hwnd }, windowsHide: true },
    );
    this.#child.stdout.on('data', (chunk: Buffer) => {
      this.#buffer += chunk.toString();
      let at = this.#buffer.indexOf('\n');
      while (at >= 0) {
        const line = this.#buffer.slice(0, at).trim();
        this.#buffer = this.#buffer.slice(at + 1);
        this.#waiting.shift()?.(line);
        at = this.#buffer.indexOf('\n');
      }
    });
  }

  #next(): Promise<string> {
    return new Promise((done) => this.#waiting.push(done));
  }

  ready(): Promise<string> {
    return this.#next();
  }

  /** Types `count` of one character, one every `everyMs`; resolves when the last is posted. */
  type(char: string, count: number, everyMs: number): Promise<string> {
    const done = this.#next();
    this.#child.stdin.write(`char ${char} ${count} ${everyMs}\n`);
    return done;
  }

  press(x: number, y: number): Promise<string> {
    const done = this.#next();
    this.#child.stdin.write(`click ${x} ${y}\n`);
    return done;
  }

  stop(): void {
    this.#child.stdin.write('quit\n');
    this.#child.stdin.end();
    if (this.#child.pid !== undefined && this.#child.exitCode === null) {
      setTimeout(() => this.#child.kill(), 2000).unref();
    }
  }
}

const results: Record<string, unknown> = {};
const { app, page } = await launchApp({
  dataDir: join(ROOT, '.tmp', `preview-keys-${Date.now().toString(36)}`),
  settings: { 'workspace.section': 'code', 'general.language': 'en' },
});
const pid = await hostPid(app);
let poster: Poster | null = null;
try {
  // Main hears every web contents' keyboard: which took it and when.
  const hwnd = await app.evaluate(({ app: electronApp, BrowserWindow, webContents }) => {
    const g = globalThis as unknown as { __keys: string[]; __t0: number };
    g.__keys = [];
    g.__t0 = Date.now();
    const appId = BrowserWindow.getAllWindows()[0]?.webContents.id;
    const watch = (wc: Electron.WebContents): void => {
      const name = (): string => (wc.id === appId ? 'app' : `page#${wc.id}`);
      const note = (what: string): void => void g.__keys.push(`${Date.now() - g.__t0} ${what}`);
      wc.on('focus', () => note(`focus ${name()}`));
      wc.on('blur', () => note(`blur ${name()}`));
      wc.on('did-finish-load', () => note(`loaded ${name()} ${wc.getURL().slice(0, 40)}`));
    };
    for (const wc of webContents.getAllWebContents()) watch(wc);
    electronApp.on('web-contents-created', (_event, wc) => watch(wc));
    const handle = BrowserWindow.getAllWindows()[0]?.getNativeWindowHandle();
    return handle === undefined ? '0' : handle.readBigUInt64LE(0).toString();
  });
  const pages = (prefix: string) =>
    app.evaluate(({ webContents }, start) => {
      const found = webContents.getAllWebContents().filter((wc) => wc.getURL().startsWith(start));
      return found.map((wc) => wc.id);
    }, prefix);
  const focus = (pageId: number | null) =>
    app.evaluate(({ BrowserWindow, webContents }, id) => {
      const win = BrowserWindow.getAllWindows()[0];
      const shown = id === null ? undefined : webContents.fromId(id);
      return {
        window: win?.isFocused() ?? false,
        app: win?.webContents.isFocused() ?? false,
        page: shown?.isFocused() ?? null,
      };
    }, pageId);
  const fieldValue = (pageId: number) =>
    app.evaluate(
      ({ webContents }, id) =>
        webContents
          .fromId(id)
          ?.executeJavaScript('document.getElementById("f")?.value ?? null') as Promise<
          string | null
        >,
      pageId,
    );
  const loads = (pageId: number) =>
    app.evaluate((_electron, id) => {
      const g = globalThis as unknown as { __keys: string[] };
      return g.__keys.filter((line) => line.includes(`loaded page#${id} `)).length;
    }, pageId);
  const composer = page.locator('.code-main [role="textbox"]');
  const typed = async (char: string): Promise<number> =>
    (((await composer.textContent()) ?? '').match(new RegExp(char, 'g')) ?? []).length;
  const until = async (check: () => Promise<boolean>, ms: number, what: string) => {
    const end = Date.now() + ms;
    while (!(await check())) {
      if (Date.now() > end) throw new Error(`timed out: ${what}`);
      await page.waitForTimeout(25);
    }
  };

  poster = new Poster(hwnd);
  say(`poster ${await poster.ready()}`);
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as never;
  }, project);
  await page.getByRole('button', { name: 'Add project' }).first().click();
  await composer.click();

  // The keys reach the message box at all (nothing loads yet). Posted keys go nowhere while
  // another window is in front (another run's app): that is said, not taken for a result.
  if (!(await focus(null)).window) throw new Error("the app's window is not in front");
  await poster.type('a', 10, 30);
  await until(async () => (await typed('a')) === 10, 5000, 'keys in the message box');
  say(`keys reach the message box: ${await typed('a')}/10`);
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Backspace');

  // 1. A turn ends and the preview loads the page by itself, keys typed throughout.
  const turn = async (
    step: string,
    words: string,
    char: string,
    known: number | null,
  ): Promise<number> => {
    writeFileSync(join(project, 'index.html'), pageFile(words));
    await composer.click();
    await page.keyboard.type(`Describe the project ${step}`);
    await page.keyboard.press('Enter');
    // The message box empties as the message is sent: the keys start in the empty box.
    await until(async () => ((await composer.textContent()) ?? '') === '', 5000, 'sent');
    const before = known === null ? 0 : await loads(known);
    // Every key the app's own page hears, and where it went: the message box, or elsewhere.
    await page.evaluate((c) => {
      const g = window as unknown as { __heard: Record<string, [number, string][]> };
      g.__heard ??= {};
      const list: [number, string][] = [];
      g.__heard[c] = list;
      // Once each key is handled: how many of it the box on screen holds, and whether it is
      // still the box that heard the first one. A box that holds fewer than it heard dropped one.
      const held: [number, number, boolean][] = [];
      const h = window as unknown as { __held: Record<string, [number, number, boolean][]> };
      h.__held ??= {};
      h.__held[c] = held;
      let first: Element | null = null;
      window.addEventListener(
        'keypress',
        (event) => {
          if (event.key !== c) return;
          const at = event.target as HTMLElement;
          const box = at.closest?.('.code-main [role="textbox"]') !== null;
          list.push([Date.now(), box ? 'box' : `${at.tagName}.${at.className}`.slice(0, 60)]);
          setTimeout(() => {
            const shown = document.querySelector('.code-main [role="textbox"]');
            first ??= shown;
            const count = (shown?.textContent ?? '').split(c).length - 1;
            held.push([Date.now(), count, shown === first]);
          }, 0);
        },
        true,
      );
    }, char);
    const keys = poster?.type(char, 140, 40) ?? Promise.resolve('');
    let pageId = known;
    await until(
      async () => {
        if (pageId === null) {
          const found = await pages('http://127.0.0.1:');
          pageId = found[0] ?? null;
        }
        return pageId !== null && (await loads(pageId)) > before;
      },
      60_000,
      `${step}: the preview's page loads`,
    );
    const id = pageId as unknown as number;
    const loadedAt = Date.now();
    const right = await focus(id);
    await page.waitForTimeout(3000);
    const later = await focus(id);
    await keys;
    await page.waitForTimeout(300);
    const box = await typed(char);
    const field = await fieldValue(id);
    const heard = await page.evaluate(
      (c) =>
        (window as unknown as { __heard: Record<string, [number, string][]> }).__heard[c] ?? [],
      char,
    );
    const away = heard
      .filter(([, where]) => where !== 'box')
      .map(([at, where]) => [at - loadedAt, where]);
    const held = await page.evaluate(
      (c) =>
        (window as unknown as { __held: Record<string, [number, number, boolean][]> }).__held[c] ??
        [],
      char,
    );
    // The first key after which the box held fewer than it had heard: when, and in which box.
    const behind = held.findIndex(([, count], index) => count < index + 1);
    const fell = held[behind];
    const dropped =
      fell === undefined ? null : { key: behind + 1, at: fell[0] - loadedAt, sameBox: fell[2] };
    if (dropped !== null)
      say(`${step}: the box fell behind the keys it heard: ${JSON.stringify(dropped)}`);
    const firstHeard = heard[0];
    const lastHeard = heard[heard.length - 1];
    const span =
      firstHeard === undefined || lastHeard === undefined
        ? null
        : [firstHeard[0] - loadedAt, lastHeard[0] - loadedAt];
    results[step] = {
      rightAfter: right,
      after3s: later,
      keysInBox: `${box}/140`,
      pageField: field,
      heardByApp: heard.length,
      heardFromTo: span,
      heardOutsideBox: away,
      boxFellBehind: dropped,
    };
    say(
      `${step}: the app heard ${heard.length} keys, from ${span?.[0]} ms to ${span?.[1]} ms of the load; outside the box ${JSON.stringify(away)}`,
    );
    say(`${step}: right after ${JSON.stringify(right)}; +3 s ${JSON.stringify(later)}`);
    say(
      `${step}: keys in the message box ${box}/140; in the page's field ${JSON.stringify(field)}`,
    );
    await page.keyboard.press('Control+A');
    await page.keyboard.press('Backspace');
    return id;
  };
  const previewId = await turn('first', 'The shop', 'k', null);
  await page.waitForTimeout(1500);

  // 2. A second turn changes the page: the preview reloads it at the end.
  await turn('second', 'The shop, changed', 'm', previewId);

  // Where an element of a page is, in the window's own pixels: what a mouse message names.
  const spotInPage = (id: number, selector: string) =>
    app.evaluate(
      async ({ BrowserWindow, screen, webContents }, [pageId, css]) => {
        const win = BrowserWindow.getAllWindows()[0];
        const target = webContents.fromId(pageId);
        if (win === undefined || target === undefined) return null;
        const find = (
          view: Electron.View,
          x: number,
          y: number,
        ): { x: number; y: number } | null => {
          for (const child of view.children) {
            const b = child.getBounds();
            const wc = (child as Electron.WebContentsView).webContents;
            if (wc !== undefined && wc.id === pageId) return { x: x + b.x, y: y + b.y };
            const deeper = find(child, x + b.x, y + b.y);
            if (deeper !== null) return deeper;
          }
          return null;
        };
        const origin = find(win.contentView, 0, 0);
        const rect = JSON.parse(
          await target.executeJavaScript(
            `JSON.stringify(document.querySelector(${JSON.stringify(css)}).getBoundingClientRect())`,
          ),
        ) as { x: number; y: number; width: number; height: number };
        if (origin === null) return null;
        const scale = screen.getDisplayMatching(win.getBounds()).scaleFactor;
        return {
          x: Math.round((origin.x + rect.x + rect.width / 2) * scale),
          y: Math.round((origin.y + rect.y + rect.height / 2) * scale),
        };
      },
      [id, selector] as const,
    );
  const spotInApp = async (locator: ReturnType<typeof page.locator>) => {
    const box = await locator.boundingBox();
    const ratio = await page.evaluate(() => window.devicePixelRatio);
    if (box === null) throw new Error('not on screen');
    return {
      x: Math.round((box.x + box.width / 2) * ratio),
      y: Math.round((box.y + box.height / 2) * ratio),
    };
  };
  const pressAt = async (spot: { x: number; y: number } | null): Promise<void> => {
    if (spot === null) throw new Error('nothing to press');
    await poster?.press(spot.x, spot.y);
    await page.waitForTimeout(300);
  };

  // 3. A press inside the page's field: the page takes the keyboard, the keys land in it.
  await pressAt(await spotInPage(previewId, '#f'));
  const pressed = await focus(previewId);
  await poster.type('p', 10, 30);
  await page.waitForTimeout(300);
  const inPage = await fieldValue(previewId);
  const inBox = await typed('p');
  results.press = { focus: pressed, pageField: inPage, keysInBox: inBox };
  say(`press: ${JSON.stringify(pressed)}; page's field ${JSON.stringify(inPage)}; box ${inBox}`);
  // A link pressed in it: the page it goes to keeps the keyboard, as before.
  const beforeLink = await loads(previewId);
  await pressAt(await spotInPage(previewId, '#go'));
  await until(async () => (await loads(previewId)) > beforeLink, 15_000, 'the next page loads');
  await page.waitForTimeout(500);
  const linked = await focus(previewId);
  await poster.type('n', 5, 30);
  await page.waitForTimeout(300);
  const inNext = await fieldValue(previewId);
  results.link = { focus: linked, pageField: inNext, keysInBox: await typed('n') };
  say(`link: ${JSON.stringify(linked)}; next page's field ${JSON.stringify(inNext)}`);

  // 4. By hand, from the message box: a new page tab, its address field pressed, Enter.
  await pressAt(await spotInApp(composer));
  const back = await focus(null);
  await page.getByRole('button', { name: 'Add a tab' }).click();
  await page.getByRole('menuitem', { name: 'Browser' }).click();
  const address = page.locator('#dock-body').getByRole('combobox', { name: 'Address' });
  await address.waitFor({ timeout: 10_000 });
  await pressAt(await spotInApp(address));
  await address.fill(ownUrl);
  const typedIn = await focus(null);
  await address.press('Enter');
  let ownId: number | null = null;
  await until(
    async () => {
      ownId = (await pages(ownUrl))[0] ?? null;
      return ownId !== null && (await loads(ownId)) > 0;
    },
    20_000,
    'the page opened by hand loads',
  );
  await page.waitForTimeout(1000);
  const byHand = await focus(ownId);
  await poster.type('h', 5, 30);
  await page.waitForTimeout(300);
  const inOwn = ownId === null ? null : await fieldValue(ownId);
  results.byHand = {
    composerPressed: back,
    beforeEnter: typedIn,
    afterLoad: byHand,
    pageField: inOwn,
  };
  say(
    `by hand: box pressed ${JSON.stringify(back)}; before Enter ${JSON.stringify(typedIn)}; ` +
      `1 s after the load ${JSON.stringify(byHand)}; its field ${JSON.stringify(inOwn)}`,
  );

  results.log = await app.evaluate(() => (globalThis as unknown as { __keys: string[] }).__keys);
  writeFileSync(join(work, 'results.json'), `${JSON.stringify(results, null, 2)}\n`);
  say(`results: ${join(work, 'results.json')}`);
} finally {
  poster?.stop();
  await app.close().catch(() => undefined);
  await untilGone(pid);
  own.close();
}
