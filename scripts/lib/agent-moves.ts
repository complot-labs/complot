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
  await form.getByLabel(/^(Name|Nombre)$/).fill(agent.name);
  if (agent.role !== undefined) await form.getByLabel(/^(Role|Rol)$/).fill(agent.role);
}

/** The panel closed, whatever it showed. */
export async function closePanel(page: Page): Promise<void> {
  const panel = page.locator('.ag-room .shell-panel');
  if (!(await panel.isVisible())) return;
  await panel.locator('.shell-panel-head > button').last().click();
}
