/** What several smokes do in the Agents section, as a person does it. */
import type { Locator, Page } from '@playwright/test';

/**
 * The room's side panel: one toggle in its header, its tabs inside. Asked for the tab it shows,
 * the panel closes; asked for the other, or closed, it shows it.
 */
export async function panelTab(page: Page, tab: 'browser' | 'details'): Promise<void> {
  const panel = page.locator('.ag-room .shell-panel');
  const toggle = page
    .locator('.ag-room .ag-head')
    .getByRole('button', { name: /side panel|panel lateral/i });
  const own = panel.getByRole('tab', {
    name: tab === 'browser' ? /^(Browser|Navegador)$/ : /^(Details|Detalles)$/,
  });
  if (!(await panel.isVisible())) await toggle.click();
  else if ((await own.getAttribute('aria-selected')) === 'true') {
    await toggle.click();
    return;
  }
  await own.click();
}

/** The panel open on that tab, whatever it showed before. */
export async function showPanelTab(page: Page, tab: 'browser' | 'details'): Promise<void> {
  const own = page.locator('.ag-room .shell-panel').getByRole('tab', {
    name: tab === 'browser' ? /^(Browser|Navegador)$/ : /^(Details|Detalles)$/,
  });
  if ((await own.count()) > 0 && (await own.getAttribute('aria-selected')) === 'true') return;
  await panelTab(page, tab);
}

/** The new-agent form: what it should do, then its name and its job in place of the proposed ones. */
export async function fillAgent(
  form: Locator,
  agent: { readonly name: string; readonly role?: string; readonly say?: string },
): Promise<void> {
  await form
    .locator('textarea')
    .first()
    .fill(agent.say ?? 'Be brief.');
  // The name and the job it proposes follow the words a third of a second later, over what is written.
  await form.page().waitForTimeout(500);
  await form.getByLabel(/^(Name|Nombre)$/).fill(agent.name);
  if (agent.role !== undefined) await form.getByLabel(/^(Role|Rol)$/).fill(agent.role);
}

/**
 * A new agent said hello. Its room is not a conversation yet: its character over the question its
 * hello ends in, and no bubble until the person writes.
 */
export async function saidHello(page: Page): Promise<void> {
  await page.locator('.ag-room .ag-hello-ask').waitFor({ timeout: 30_000 });
}

/**
 * Writes in the room's field and sends it, and waits for the turn it starts: seen at work, or
 * already at its end when it was over before anybody looked.
 */
export async function sayInRoom(page: Page, text: string): Promise<void> {
  await page.locator('.ag-room .composer-editor').click();
  await page.keyboard.insertText(text);
  await page.keyboard.press('Enter');
  await page.waitForFunction(
    (words) => {
      if (document.querySelector('.ag-room[data-busy]') !== null) return true;
      const rows = [...document.querySelectorAll<HTMLElement>('.ag-room .th-item')];
      const said = rows.findLastIndex((row) => row.dataset.kind === 'user');
      return (
        said >= 0 &&
        rows[said]?.textContent?.includes(words) === true &&
        rows.slice(said + 1).some((row) => row.dataset.kind === 'footer')
      );
    },
    text,
    { timeout: 15_000 },
  );
}

/** In its details, something it does on its own: at a time (a routine) or when something happens (a watch). */
export async function addOnItsOwn(page: Page, when: 'time' | 'event'): Promise<void> {
  await page.locator('[data-action="add-on-its-own"]').click();
  await page
    .getByRole('menuitem', {
      name:
        when === 'time'
          ? /^(At a time|A una hora)$/
          : /^(When something happens|Cuando pase algo)$/,
    })
    .click();
}

/** The panel closed, whatever it showed. */
export async function closePanel(page: Page): Promise<void> {
  const panel = page.locator('.ag-room .shell-panel');
  if (!(await panel.isVisible())) return;
  await panel.locator('.shell-panel-head > button').last().click();
}

/** The new-agent form's line of model and permissions, open: its controls are behind it. */
export async function openRuns(form: Locator): Promise<void> {
  const line = form.locator('[data-control="runs-on"]');
  await line.waitFor({ timeout: 120_000 });
  if ((await line.getAttribute('aria-expanded')) !== 'true') await line.click();
}
