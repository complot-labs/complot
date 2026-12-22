import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import {
  hostPid,
  launchApp,
  processMemory,
  ROOT,
  removeDir,
  tempDataDir,
  windowVisible,
} from '../../scripts/lib/app.ts';

/**
 * Drives the real built app (run `pnpm smoke`, which builds first) against a
 * throwaway data folder.
 */

/**
 * Private memory of every process of the app at rest, in MB: the budget in
 * docs/architecture.md. Private, not working set: Windows trims working sets
 * when memory is short, so the same app reads 440 MB on a busy machine and
 * 630 MB on a quiet one.
 */
const MEMORY_AT_REST_MB = 450;

const section = (page: Page, name: 'code' | 'agents') => page.locator(`[data-section="${name}"]`);

async function isAlive(pid: number): Promise<boolean> {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test('the app starts, persists, hides to the tray, survives a host crash and asks before quitting', async () => {
  const dataDir = tempDataDir();
  let app: ElectronApplication | undefined;
  try {
    // The window appears with the native chrome and the host connected.
    let page: Page;
    ({ app, page } = await launchApp({ dataDir }));
    expect(await windowVisible(app)).toBe(true);
    await expect(section(page, 'code')).toBeVisible();

    // The section switch swaps the workspace and keeps the other one mounted.
    await page.getByRole('tab', { name: 'Agents' }).click();
    await expect(section(page, 'agents')).toBeVisible();
    // Put away, its boxes keep their place: the mark says it, not its size.
    await expect(section(page, 'code')).toHaveAttribute('hidden', '');
    await expect(section(page, 'code')).toHaveCount(1);
    await page.keyboard.press('Control+1');
    await expect(section(page, 'code')).toBeVisible();
    await page.keyboard.press('Control+2');
    await expect(section(page, 'agents')).toBeVisible();
    await page.keyboard.press('Control+b');
    await expect(section(page, 'agents').locator('aside')).toBeHidden();
    await page.keyboard.press('Control+b');
    await expect(section(page, 'agents').locator('aside')).toBeVisible();

    // A setting round-trips through the host: the dialog changes the language live.
    await page.keyboard.press('Control+,');
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await expect(settings).toBeVisible();
    await settings.getByRole('radio', { name: 'Español' }).click();
    await expect(page.getByRole('dialog', { name: 'Configuración' })).toBeVisible();
    // The app behind a modal dialog is hidden from assistive technology, not from the eye.
    await expect(page.getByRole('tab', { name: 'Agentes', includeHidden: true })).toBeVisible();
    const search = page.getByRole('combobox', { name: 'Buscar en la configuración' });
    await search.fill('oscuro');
    await expect(page.getByRole('option', { name: 'Tema' })).toBeVisible();
    // Escape first clears the search box, then closes the dialog.
    await page.keyboard.press('Escape');
    await expect(search).toHaveValue('');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // Close hides to the tray; the host keeps running and still answers.
    const firstHost = await hostPid(app);
    expect(firstHost).toBeDefined();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
    await expect.poll(() => windowVisible(app as ElectronApplication)).toBe(false);
    await expect(page.locator('html')).toHaveAttribute('data-window', 'hidden');
    expect(await hostPid(app)).toBe(firstHost);
    await page.keyboard.press('Control+1');
    await expect(section(page, 'code')).toBeAttached();
    await expect(section(page, 'agents')).toHaveAttribute('hidden');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.show());
    await expect(page.locator('html')).toHaveAttribute('data-window', 'visible');

    // Killing the host restarts it and the renderer reconnects without a reload.
    const marker = await page.evaluate(() => {
      (globalThis as unknown as { __marker: number }).__marker = 1;
      return 1;
    });
    process.kill(firstHost as number);
    await expect.poll(async () => isAlive(firstHost as number)).toBe(false);
    await expect
      .poll(
        async () => {
          const pid = await hostPid(app as ElectronApplication);
          return pid !== undefined && pid !== firstHost;
        },
        { timeout: 20_000 },
      )
      .toBe(true);
    await expect(page.locator('html')).toHaveAttribute('data-host', 'connected', {
      timeout: 20_000,
    });
    expect(
      await page.evaluate(() => (globalThis as unknown as { __marker?: number }).__marker),
    ).toBe(marker);
    await page.getByRole('tab', { name: 'Agentes' }).click();
    await expect(section(page, 'agents')).toBeVisible();

    // A page that loads again while the window is on screen (as after a renderer
    // crash, or a launch slower than the window's fallback) learns that it is.
    await page.reload();
    await expect(section(page, 'agents')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-window', 'visible');

    // Everything survives a restart of the whole app.
    await app.close();
    ({ app, page } = await launchApp({ dataDir }));
    await expect(section(page, 'agents')).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Agentes' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'es');

    // Idle memory per process.
    await page.waitForTimeout(5000);
    const memory = await processMemory(app);
    const host = await hostPid(app);
    const rows = memory.map((m) => ({
      process:
        m.pid === host
          ? 'host'
          : m.type === 'Browser'
            ? 'main'
            : m.type === 'Tab'
              ? 'renderer'
              : m.type,
      name: m.name,
      pid: m.pid,
      workingSetMB: m.workingSetMB,
      privateMB: m.privateMB,
    }));
    const sum = (of: (row: (typeof rows)[number]) => number): number =>
      Math.round(rows.reduce((all, row) => all + of(row), 0) * 10) / 10;
    const total = sum((row) => row.workingSetMB);
    const held = sum((row) => row.privateMB);
    console.table(rows);
    console.log(`total working set: ${total} MB, private: ${held} MB`);
    mkdirSync(join(ROOT, 'test-results'), { recursive: true });
    writeFileSync(
      join(ROOT, 'test-results', 'memory.json'),
      JSON.stringify({ rows, total, private: held }, null, 2),
    );
    // The budget of docs/architecture.md (Budget): every process of the app at rest.
    expect(held).toBeGreaterThan(0);
    expect(held).toBeLessThan(MEMORY_AT_REST_MB);
    await app.close();

    // Quit asks first while the host reports work, and states the count.
    ({ app, page } = await launchApp({ dataDir, env: { COMPLOT_TEST_BUSY: '2' } }));
    await app.evaluate(({ dialog }) => {
      const asked: string[] = [];
      (globalThis as unknown as { __asked: string[] }).__asked = asked;
      (globalThis as unknown as { __answer: number }).__answer = 1;
      dialog.showMessageBox = (async (...args: unknown[]) => {
        const options = args.at(-1) as { message: string };
        asked.push(options.message);
        return {
          response: (globalThis as unknown as { __answer: number }).__answer,
          checkboxChecked: false,
        };
      }) as typeof dialog.showMessageBox;
    });
    await app.evaluate(({ app: electronApp }) => electronApp.quit());
    await expect
      .poll(() =>
        (app as ElectronApplication).evaluate(
          () => (globalThis as unknown as { __asked: string[] }).__asked,
        ),
      )
      .toEqual(['Hay 2 tareas en marcha']);
    expect(await hostPid(app)).toBeDefined();

    // The tray's menu is Open, then Quit by its full name; its Quit asks in the app's own
    // dialog, never in the system's box, and Cancel leaves everything running.
    interface Tray {
      rows(): { label: string; kind: string }[];
      press(label: string): boolean;
    }
    const tray = <T>(use: string): Promise<T> =>
      (app as ElectronApplication).evaluate(
        (_electron, body) =>
          new Function('tray', `return ${body}`)(
            (globalThis as unknown as { __complotTray: Tray }).__complotTray,
          ) as T,
        use,
      );
    expect(
      (await tray<{ label: string; kind: string }[]>('tray.rows()')).map((row) =>
        row.kind === 'separator' ? '—' : row.label,
      ),
    ).toEqual(['Abrir', '—', 'Salir de Complot']);
    expect(await tray<boolean>('tray.press("Salir de Complot")')).toBe(true);
    const question = page.getByRole('alertdialog');
    await expect(question).toContainText('¿Salir de Complot?');
    await expect(question).toContainText('Hay 2 tareas en marcha y se detendrán');
    await expect(question.getByRole('button', { name: 'Cancelar' })).toBeFocused();
    await question.getByRole('button', { name: 'Cancelar' }).click();
    await expect(question).toHaveCount(0);
    expect(await hostPid(app)).toBeDefined();
    expect(
      await app.evaluate(() => (globalThis as unknown as { __asked: string[] }).__asked),
      'the system box was not used for the tray',
    ).toHaveLength(1);

    // Asked again and answered with Quit: the app ends.
    const closed = app.waitForEvent('close');
    expect(await tray<boolean>('tray.press("Salir de Complot")')).toBe(true);
    await question.getByRole('button', { name: 'Salir', exact: true }).click();
    await closed;
    app = undefined;
  } finally {
    await app?.close().catch(() => undefined);
    removeDir(dataDir);
  }
});
