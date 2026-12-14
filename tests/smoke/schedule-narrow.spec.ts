import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';
import { type SeedRoutine, seedRoutines } from '../../scripts/lib/schedule-seed.ts';

/**
 * Routines in a 720 × 600 window, in Spanish (its sentences are the longest), in the real built
 * app with the demo tool: the side panel's routine form is a dialog with the room the window
 * has, Save in sight; under Before each row's sentence keeps one line and its marks give way,
 * the newest kept. Routines and runs are written into the closed app's data; names invented.
 */

async function narrow(app: ElectronApplication, page: Page): Promise<void> {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setContentSize(720, 600);
  });
  await page.waitForFunction(() => window.innerWidth === 720, undefined, { timeout: 10_000 });
}

const EARLIER = ['ran', 'news', 'ran', 'ran', 'skipped', 'ran', 'news', 'ran', 'ran'] as const;

const ROUTINES: SeedRoutine[] = [
  {
    agent: 'Keeper',
    name: 'Paquete',
    instruction: 'Mirar el estado del envío de prueba.',
    reason: 'Saber cuándo llega',
    schedule: { kind: 'interval', every: 2, unit: 'hours', from: null, to: null, days: null },
    life: { kind: 'always' },
    runs: [...EARLIER, 'news'],
  },
  {
    agent: 'Keeper',
    name: 'Gastos',
    instruction: 'Sumar los gastos de la semana de prueba.',
    reason: 'Cerrar la semana',
    schedule: { kind: 'daily', time: '18:00' },
    life: { kind: 'always' },
    runs: [...EARLIER, 'failed'],
    failure: 'La página de prueba no cargó a tiempo',
  },
  {
    agent: 'Keeper',
    name: 'Facturas',
    instruction: 'Revisar las facturas de prueba del mes.',
    reason: 'No olvidar ninguna',
    schedule: { kind: 'monthly', day: 1, time: '10:00' },
    life: { kind: 'always' },
    runs: ['ran', 'news'],
  },
];

test('at 720 × 600 the routine form has its room and Before keeps each sentence on one line', async () => {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true });
  const work = mkdtempSync(join(ROOT, '.tmp', 'schedule-narrow-'));
  const dataDir = join(work, 'data');
  const settings = {
    'workspace.section': 'agents',
    'general.language': 'es',
    'workspace.agentsPanelOpen': true,
  };
  let app: ElectronApplication | undefined;
  try {
    let launched = await launchApp({ dataDir, settings });
    app = launched.app;
    let page = launched.page;
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await test.step('the panel’s routine form is a dialog with the room the window has', async () => {
      await page.locator('[data-action="new-agent"]').click();
      const create = page.locator('[data-form="create-agent"]');
      await create.getByLabel('Nombre', { exact: true }).fill('Keeper');
      await create.getByLabel('Rol', { exact: true }).fill('Lleva las cuentas');
      await create.getByLabel('Instrucciones').fill('Ser breve.');
      await create.locator('[data-action="create"]').click();
      await expect(page.locator('.ag-head-name')).toHaveText('Keeper');
      await expect(page.locator('.ag-room[data-busy]')).toHaveCount(0, { timeout: 90_000 });
      await narrow(app as ElectronApplication, page);
      await page.getByRole('tab', { name: 'Detalles' }).click();
      await page
        .locator('[data-section="routines"]')
        .evaluate((element) => element.scrollIntoView({ block: 'start' }));
      await page.locator('[data-action="new-routine"]').click();
      const dialog = page.locator('.ag-routine-dialog');
      await expect(dialog).toBeVisible();
      const form = dialog.locator('.ag-routine-form');
      await expect(form.locator('[data-action="save-routine"]')).toBeInViewport();
      // The fields have the window's room, not a popover's under a button: all they need, or
      // at least half the window.
      const room = await form
        .locator('.ag-routine-fields')
        .evaluate((element) => ({ shown: element.clientHeight, whole: element.scrollHeight }));
      expect(room.shown).toBeGreaterThanOrEqual(Math.min(room.whole, 300));
      await form.locator('input').first().fill('Resumen');
      await form.locator('textarea').fill('Contar en una línea qué hay hoy.');
      await form.locator('[data-action="save-routine"]').click();
      await expect(dialog).toHaveCount(0);
      await expect(page.locator('.ag-routine')).toHaveCount(1);
    });

    await app.close();
    app = undefined;
    expect(seedRoutines(dataDir, ROUTINES)).toBe(ROUTINES.length);
    launched = await launchApp({ dataDir, settings });
    app = launched.app;
    page = launched.page;
    page.on('pageerror', (error) => errors.push(error.message));

    await test.step('under Before each sentence keeps one line and the marks give way', async () => {
      await narrow(app as ElectronApplication, page);
      await page.locator('[data-action="open-schedule"]').click();
      await expect(page.locator('.sc-screen')).toHaveAttribute('data-ready', '');
      const rows = page.locator('.sc-part[data-part="before"] .sc-row[data-before]');
      await expect(rows).toHaveCount(ROUTINES.length);
      await rows.first().evaluate((element) => element.scrollIntoView({ block: 'center' }));
      const seen = await rows.evaluateAll((list) =>
        list.map((row) => {
          const life = row.querySelector<HTMLElement>('.sc-row-life');
          const line = row.querySelector<HTMLElement>('.sc-row-line');
          const marks = [...row.querySelectorAll<HTMLElement>('.sc-mark')];
          const height = life === null ? 0 : life.getBoundingClientRect().height;
          const lineHeight =
            life === null ? 0 : Number.parseFloat(getComputedStyle(life).lineHeight);
          const right = line?.getBoundingClientRect().right ?? 0;
          return {
            name: row.querySelector('.sc-row-name')?.textContent ?? '',
            oneLine: height > 0 && height <= lineHeight + 1,
            inside: marks.every((mark) => mark.getBoundingClientRect().right <= right + 0.5),
            hidden: Number(row.querySelector('.sc-marks')?.getAttribute('data-hidden') ?? 0),
            newest: marks.at(-1)?.getAttribute('data-mark') ?? null,
          };
        }),
      );
      for (const row of seen) {
        expect(row, row.name).toMatchObject({ oneLine: true, inside: true });
      }
      // Ten runs do not fit beside a sentence at this width: the oldest gave way, the newest
      // stayed (the news of Paquete). Beside the longest sentence and Run again, all gave way.
      const paquete = seen.find((row) => row.name === 'Paquete');
      expect(paquete).toMatchObject({ newest: 'news' });
      expect(paquete?.hidden).toBeGreaterThan(0);
      const gastos = seen.find((row) => row.name === 'Gastos');
      expect(gastos?.hidden).toBeGreaterThan(0);
      expect([null, 'failed']).toContain(gastos?.newest);
    });
    expect(errors).toEqual([]);
  } finally {
    await app?.close().catch(() => undefined);
    removeDir(work);
  }
});
