/**
 * Screenshot of the built app for a visual check, against a throwaway data folder.
 *
 *   pnpm shot -- --out shot.png [--route "/#/dev/gallery"] [--theme dark|light]
 *                [--material none|mica|acrylic] [--language en|es]
 *                [--width 1280 --height 800] [--frame] [--no-build] [--keep]
 *
 * By default it captures the page (web contents). `--frame` captures the
 * window from the screen instead, with the native caption buttons and the
 * system material; the window is brought to the front for that.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildApp, launchApp, removeDir, tempDataDir } from './lib/app.ts';

// `pnpm shot -- --out x.png` forwards the `--` separator; drop it.
const argv = process.argv.slice(2);
const { values } = parseArgs({
  args: argv[0] === '--' ? argv.slice(1) : argv,
  options: {
    out: { type: 'string' },
    route: { type: 'string' },
    theme: { type: 'string' },
    material: { type: 'string' },
    language: { type: 'string' },
    width: { type: 'string', default: '1280' },
    height: { type: 'string', default: '800' },
    frame: { type: 'boolean', default: false },
    'no-build': { type: 'boolean', default: false },
    keep: { type: 'boolean', default: false },
  },
  allowPositionals: true,
});

if (values.out === undefined) {
  process.stderr.write('Missing --out <file.png>\n');
  process.exit(2);
}
const out = resolve(values.out);
const width = Number(values.width);
const height = Number(values.height);

if (!values['no-build']) buildApp();

const settings: Record<string, string> = {};
if (values.theme) settings['appearance.theme'] = values.theme;
if (values.material) settings['appearance.material'] = values.material;
if (values.language) settings['general.language'] = values.language;

const dataDir = tempDataDir();
const { app, page } = await launchApp({ dataDir, settings });
try {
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
  if (values.route) {
    // Accepts "/#/dev/gallery", "#/dev/gallery" or "/dev/gallery" (and survives shells
    // that rewrite a leading slash into a path).
    const at = values.route.indexOf('#');
    const hash = at >= 0 ? values.route.slice(at) : `#${values.route}`;
    await page.evaluate(`window.location.hash = ${JSON.stringify(hash)}`);
  }
  await page.waitForTimeout(600);
  mkdirSync(dirname(out), { recursive: true });
  if (values.frame) {
    const rect = await app.evaluate(({ BrowserWindow, screen }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) throw new Error('no window');
      win.setAlwaysOnTop(true);
      win.focus();
      return screen.dipToScreenRect(win, win.getBounds());
    });
    await page.waitForTimeout(400);
    const script = [
      'Add-Type -AssemblyName System.Drawing',
      'Add-Type -TypeDefinition \'using System.Runtime.InteropServices; public static class Dpi { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }\'',
      '[void][Dpi]::SetProcessDPIAware()',
      `$b = New-Object System.Drawing.Bitmap ${rect.width}, ${rect.height}`,
      '$g = [System.Drawing.Graphics]::FromImage($b)',
      `$g.CopyFromScreen(${rect.x}, ${rect.y}, 0, 0, $b.Size)`,
      `$b.Save('${out.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)`,
    ].join('; ');
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
  } else {
    await page.screenshot({ path: out });
  }
  process.stdout.write(`${out}\n`);
} finally {
  await app.close();
  if (values.keep) process.stdout.write(`data folder kept: ${dataDir}\n`);
  else removeDir(dataDir);
}
