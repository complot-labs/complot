import { mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Page, test } from '@playwright/test';
import { launchApp, ROOT, removeDir } from '../../scripts/lib/app.ts';

/**
 * Settings › Accounts in Spanish over every state its fixtures hold (`#/dev/settings`: signed
 * in, signed out, a check that failed, not installed, a usage figure that could not be read
 * again, an update the app runs, one installed another way, one that failed): no line of it is
 * English. A tool's own names, versions, commands and the fixture's address are the tool's, and
 * stay as written.
 */

/** Words an English line has and a Spanish one does not. */
const ENGLISH =
  /\b(the|is|not|and|with|this|that|from|after|its|your|only|update|updates|sign|signed|failed|reports|usage|installed|first|turn|tool|again|check|run|way|appears)\b/i;
/** What stays as written in every language: names, versions, commands, addresses. */
const AS_WRITTEN = [
  /^(Claude Code|Codex|OpenCode|Grok|Antigravity|Cursor|Claude Max|Plus|Max)$/,
  /^[\d.]+( → [\d.]+)?$/,
  /@example\.com/,
];

test('Settings › Accounts in Spanish has no English line, in any state of its tools', async () => {
  const base = join(ROOT, '.tmp');
  mkdirSync(base, { recursive: true });
  const dataDir = mkdtempSync(join(base, 'smoke-accounts-'));
  let app: ElectronApplication | undefined;
  try {
    let page: Page;
    ({ app, page } = await launchApp({ dataDir, settings: { 'general.language': 'es' } }));
    await page.evaluate(`window.location.hash = '#/dev/settings'`);
    await page.locator('[data-open="accounts"]').click();
    const dialog = page.getByRole('dialog', { name: 'Configuración' });
    await expect(dialog).toBeVisible();
    // Every state is there: the failed update's line and what to do among them.
    await expect(dialog.getByText('En uso por otro programa', { exact: true })).toBeVisible();
    await expect(dialog.getByText('Cerrar Grok donde esté abierto y reintentar')).toBeVisible();
    // Its command and exit code are not on the card: they are behind Details.
    await expect(dialog.locator('.tu-full-command')).toBeHidden();
    await expect(dialog.locator('.tu-exit')).toBeHidden();
    await dialog.locator('.tu-details').getByRole('button', { name: 'Detalles' }).click();
    await expect(dialog.locator('.tu-full-command')).toHaveText(/grok@latest$/);
    await expect(dialog.locator('.tu-exit')).toHaveText('Código de salida 1');
    // The tools that are not installed fold into one row: open it, its lines are words too.
    await dialog.getByRole('button', { name: /sin instalar/ }).click();
    await expect(dialog.getByText('Instalar desde una terminal:')).toBeVisible();
    // Each piece of text on the page, as drawn: one per element that holds text of its own.
    const lines = await dialog.locator('.settings-page-scroll').evaluate((root) => {
      const out: string[] = [];
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const text = node.textContent?.trim() ?? '';
        const parent = node.parentElement;
        // A command is the tool's own, as written.
        const asWritten = parent?.closest('.tu-full-command, .settings-step-command');
        if (
          text !== '' &&
          asWritten == null &&
          parent?.closest('[hidden], [aria-hidden="true"]') == null
        ) {
          out.push(text);
        }
      }
      return out;
    });
    const commands = await dialog
      .locator('.tu-full-command, .settings-step-command')
      .allInnerTexts();
    const english = lines.filter(
      (line) =>
        !commands.includes(line) &&
        !AS_WRITTEN.some((pattern) => pattern.test(line)) &&
        ENGLISH.test(line),
    );
    expect(english).toEqual([]);
    // A failed check's detail too: the exit code in the person's words, not an error's.
    await page.mouse.move(2, 2);
    await dialog.getByText('La verificación de Antigravity falló').hover();
    await expect(page.locator('.ui-tip[data-open]')).toHaveText(
      'Antigravity no respondió: código de salida 2',
    );
  } finally {
    await app?.close();
    removeDir(dataDir);
  }
});
