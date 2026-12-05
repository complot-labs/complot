/**
 * Screenshots of `#/dev/browser` in both themes, wide and narrow: a person's
 * tab and the live preview of a scripted agent, captured from the screen
 * (page views are native and not part of a page capture), plus the overlay
 * state captured from the page. Local pages only; throwaway data in `.tmp/`.
 *
 *   node scripts/browser-shots.ts --out <folder> [--no-build]
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { ElectronApplication, Page } from '@playwright/test';
import { buildApp, launchApp, ROOT, removeDir } from './lib/app.ts';
import { serveTestSite } from './lib/browser-site.ts';
import { connectHub, grantEnv } from './lib/hub-client.ts';

const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: { out: { type: 'string' }, 'no-build': { type: 'boolean', default: false } },
});
if (values.out === undefined) {
  process.stderr.write('Missing --out <folder>\n');
  process.exit(2);
}
const out = resolve(values.out);
mkdirSync(out, { recursive: true });
if (!values['no-build']) buildApp();
mkdirSync(join(ROOT, '.tmp'), { recursive: true });
const site = await serveTestSite();

async function resize(app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) return;
      win.unmaximize();
      win.setSize(size.width, size.height);
      win.center();
    },
    { width, height },
  );
}

/** Captures the window from the screen, with the native page views in it. */
async function frame(app: ElectronApplication, page: Page, file: string): Promise<void> {
  const rect = await app.evaluate(({ BrowserWindow, screen }) => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) throw new Error('no window');
    win.setAlwaysOnTop(true);
    win.focus();
    return screen.dipToScreenRect(win, win.getBounds());
  });
  await page.waitForTimeout(700);
  const script = [
    'Add-Type -AssemblyName System.Drawing',
    'Add-Type -TypeDefinition \'using System.Runtime.InteropServices; public static class Dpi { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }\'',
    '[void][Dpi]::SetProcessDPIAware()',
    `$b = New-Object System.Drawing.Bitmap ${rect.width}, ${rect.height}`,
    '$g = [System.Drawing.Graphics]::FromImage($b)',
    `$g.CopyFromScreen(${rect.x}, ${rect.y}, 0, 0, $b.Size)`,
    `$b.Save('${file.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)`,
  ].join('; ');
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]?.setAlwaysOnTop(false),
  );
}

try {
  for (const theme of ['dark', 'light'] as const) {
    const work = mkdtempSync(join(ROOT, '.tmp', 'browser-shots-'));
    const grants = join(work, 'grants');
    mkdirSync(grants);
    const { app, page } = await launchApp({
      dataDir: join(work, 'data'),
      settings: { 'appearance.theme': theme },
      env: grantEnv(grants, [
        { name: 'demo', profile: 'agent:demo', mode: 'free', approval: 'deny' },
      ]),
    });
    try {
      await resize(app, 1440, 900);
      await page.evaluate("window.location.hash = '#/dev/browser'");
      await page.getByLabel('Address').fill(`${site.origin}/forms.html`);
      await page.getByRole('button', { name: 'Open', exact: true }).click();
      const hub = await connectHub(grants, 'demo');
      await hub.call('navigate', { url: `${site.origin}/forms.html` });
      const outline = (await hub.call('read', { filter: 'interactive' })).text;
      const ref = (name: string) =>
        outline
          .split('\n')
          .find((l) => l.includes(`"${name}"`))
          ?.match(/\[(e\d+)\]/)?.[1] ?? '';
      await hub.call('type', { ref: ref('Email'), text: 'agent@example.test' });
      await hub.call('select', { ref: ref('Plan'), values: ['Team'] });
      // The capture happens while the agent's cursor and outline are on the preview.
      void hub.call('hover', { ref: ref('Create account') });
      await frame(app, page, join(out, `dev-browser-${theme}-wide.png`));
      await resize(app, 960, 800);
      await page.waitForTimeout(800);
      void hub.call('hover', { ref: ref('Buy now') });
      await frame(app, page, join(out, `dev-browser-${theme}-narrow.png`));
      await resize(app, 1440, 900);
      await page.getByLabel('Overlay').check();
      await page.waitForTimeout(1200);
      await page.screenshot({ path: join(out, `dev-browser-${theme}-overlay.png`) });
      await page.getByLabel('Overlay').uncheck();
      await hub.close();
    } finally {
      await app.close().catch(() => undefined);
      removeDir(work);
    }
  }
  process.stdout.write(`${out}\n`);
} finally {
  await site.close();
}
