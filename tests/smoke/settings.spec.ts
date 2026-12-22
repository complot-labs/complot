import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { launchApp, removeDir, tempDataDir } from '../../scripts/lib/app.ts';

/**
 * Settings in the real built app (run `pnpm smoke`, which builds first),
 * against a throwaway data folder and a throwaway global Git config: the
 * person's own config is never read or written (GIT_CONFIG_GLOBAL). Nothing
 * here opens a folder or starts an installed tool.
 */

test.describe.configure({ mode: 'serial' });

let app: ElectronApplication;
let page: Page;
let dataDir: string;
let gitConfig: string;

const dialog = (): Locator => page.getByRole('dialog', { name: 'Settings' });
const search = (): Locator => dialog().getByRole('combobox', { name: 'Search settings' });
const results = (): Locator => dialog().getByRole('option');
const title = (): Locator => dialog().locator('#settings-page-title');
const row = (pageId: string, id: string): Locator =>
  dialog().locator(`[id="settings-row-${pageId}-${id}"]`);
const navPages = (): Promise<(string | null)[]> =>
  dialog()
    .locator('.settings-nav-item')
    .evaluateAll((items) => items.map((item) => item.getAttribute('data-page')));

async function show(route: string): Promise<void> {
  await page.evaluate(`window.location.hash = ${JSON.stringify(route)}`);
  await expect(dialog()).toBeVisible();
}

async function close(): Promise<void> {
  for (let i = 0; i < 4 && (await page.getByRole('dialog').count()) > 0; i++) {
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
  }
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

test.beforeAll(async () => {
  dataDir = tempDataDir();
  mkdirSync(dataDir, { recursive: true });
  gitConfig = join(dataDir, 'gitconfig');
  writeFileSync(gitConfig, '[user]\n\tname = Ada Example\n\temail = ada@example.com\n');
  ({ app, page } = await launchApp({
    dataDir,
    settings: { 'appearance.theme': 'dark' },
    env: { GIT_CONFIG_GLOBAL: gitConfig, GIT_CONFIG_NOSYSTEM: '1' },
  }));
});

test.afterAll(async () => {
  await app?.close();
  removeDir(dataDir);
});

test('opens on itself, lists only the pages that have something, and gives the focus back', async () => {
  const gear = page.getByRole('button', { name: 'Settings' }).first();
  await gear.click();
  await expect(dialog()).toBeVisible();
  // No field asks for the eye: the dialog has the focus, and what is typed still searches.
  await expect(dialog()).toBeFocused();
  // A page without content is not in the navigation: no project yet, so no Code;
  // nothing registered for the terminal.
  expect(await navPages()).toEqual([
    'general',
    'appearance',
    'shortcuts',
    'notifications',
    'accounts',
    'models',
    'agents',
    'apps',
    'git',
    'browser',
    'voice',
    'privacy',
    'advanced',
    'about',
  ]);
  await expect(title()).toHaveText('General');

  // Arrows walk the list of pages; Ctrl+PageDown and Ctrl+PageUp step from anywhere.
  await page.keyboard.press('ArrowDown');
  await expect(dialog().locator('.settings-nav-item[data-page="general"]')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(title()).toHaveText('Appearance');
  await page.keyboard.press('Control+PageDown');
  await expect(title()).toHaveText('Shortcuts');
  await page.keyboard.press('Control+PageUp');
  await page.keyboard.press('Control+PageUp');
  await expect(title()).toHaveText('General');

  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(gear).toBeFocused();
});

test('the search finds rows by name, by another language, by an option and by keys, and lands on the row', async () => {
  await page.keyboard.press('Control+,');
  await expect(dialog()).toBeFocused();

  // Typed on the dialog, the letters land in the search. Results replace the navigation; the
  // first one is preselected.
  await page.keyboard.type('accent');
  await expect(search()).toBeFocused();
  await expect(search()).toHaveValue('accent');
  await expect(results().first()).toContainText('Accent');
  await expect(results().first()).toHaveAttribute('aria-selected', 'true');
  await expect(dialog().locator('.settings-nav-item')).toHaveCount(0);

  // Enter opens the page, centers the row and gives its control the focus.
  await page.keyboard.press('Enter');
  await expect(title()).toHaveText('Appearance');
  await expect(row('appearance', 'accent').locator(':focus')).toHaveCount(1);
  await expect(search()).toHaveValue('');
  expect(await page.evaluate('window.location.hash')).toBe('#/settings/appearance/accent');

  // Spanish words find the row while the interface is in English, accents or not.
  await page.keyboard.press('/');
  await expect(search()).toBeFocused();
  await search().fill('LIQUIDO');
  await expect(results().first()).toContainText('Glass');
  // An option's own label finds its row.
  await search().fill('oscuro');
  await expect(results().filter({ hasText: 'Theme' })).toHaveCount(1);
  // Keys find shortcuts, and only the ones with those keys.
  await search().fill('ctrl b');
  await expect(results().first()).toContainText('Toggle sidebar');
  await expect(results().filter({ hasText: 'Open settings' })).toHaveCount(0);
  // Every word must match.
  await search().fill('accent zzz');
  await expect(results()).toHaveCount(0);
  await expect(dialog().locator('#settings-results')).toContainText('Nothing matches');

  // Escape peels one layer: first the text, then the dialog.
  await page.keyboard.press('Escape');
  await expect(search()).toHaveValue('');
  await expect(dialog()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a change applies at once, shows its reset, and goes back with it', async () => {
  await show('#/settings/appearance');
  const theme = row('appearance', 'theme');
  await expect(theme.getByRole('radio', { name: 'Dark' })).toBeChecked();

  // A choice made by picture shows its picture. A theme preview and an accent dot take their
  // size from their frame: a frame that stops stretching leaves a strip, or nothing at all.
  const pictures = (of: Locator) =>
    of.locator('.settings-pick-frame').evaluateAll((frames) =>
      frames.map((frame) => {
        const box = (frame.firstElementChild ?? frame).getBoundingClientRect();
        return { width: Math.round(box.width), height: Math.round(box.height) };
      }),
    );
  const previews = await pictures(theme);
  expect(previews).toHaveLength(3);
  expect(previews.filter((box) => box.width < 96 || box.height < 60)).toEqual([]);
  const dots = await pictures(row('appearance', 'accent'));
  expect(dots.length).toBeGreaterThan(6);
  expect(dots.filter((box) => box.width < 16 || box.height < 16)).toEqual([]);
  await theme.getByRole('radio', { name: 'Light' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  // The reset glyph exists only while the value differs from its default, and says where it leads.
  const reset = theme.getByRole('button', { name: 'Reset to System' });
  await expect(reset).toBeVisible();
  await reset.click();
  await expect(theme.getByRole('radio', { name: 'System' })).toBeChecked();
  await expect(theme.getByRole('button', { name: /Reset/ })).toHaveCount(0);

  // A dependent row appears with what it depends on, and leaves with it.
  await expect(row('appearance', 'backdrop-intensity')).toBeVisible();
  await row('appearance', 'backdrop').getByRole('switch').click();
  await expect(row('appearance', 'backdrop-intensity')).toHaveCount(0);
  await row('appearance', 'backdrop').getByRole('button', { name: /Reset/ }).click();
  await expect(row('appearance', 'backdrop-intensity')).toBeVisible();
  await close();
});

test('a shortcut is recorded, a conflict is replaced, and everything resets', async () => {
  await show('#/settings/shortcuts');
  const showCode = row('shortcuts', 'shell.showCode');
  const palette = row('shortcuts', 'shell.commandPalette');
  await expect(showCode).toContainText('Ctrl');

  // Escape while recording only ends the recording.
  await showCode.locator('.settings-recorder').click();
  await expect(showCode.locator('.settings-recorder')).toHaveAttribute('data-recording', '');
  await page.keyboard.press('Escape');
  await expect(showCode.locator('.settings-recorder')).not.toHaveAttribute('data-recording', '');
  await expect(dialog()).toBeVisible();

  // Keys another shortcut has: nothing changes until Replace is chosen.
  await showCode.locator('.settings-recorder').click();
  await page.keyboard.press('Control+k');
  await expect(showCode).toContainText('Ctrl+K is used by “Command palette”');
  await showCode.getByRole('button', { name: 'Replace' }).click();
  await expect(showCode.locator('.settings-recorder')).toContainText('K');
  await expect(palette.locator('.settings-recorder')).toContainText('None');

  // The new keys work at once: outside the dialog, Ctrl+K no longer opens the palette.
  await close();
  await page.getByRole('tab', { name: 'Agents' }).click();
  await page.keyboard.press('Control+k');
  await expect(page.locator('#section-code:not([hidden])')).toBeAttached();
  await expect(page.locator('.ui-palette')).toHaveCount(0);

  // Reset all exists only while something was changed.
  await show('#/settings/shortcuts');
  await dialog().getByRole('button', { name: 'Reset all' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Reset all' }).click();
  await expect(palette.locator('.settings-recorder')).toContainText('K');
  await expect(showCode.locator('.settings-recorder')).toContainText('1');
  await expect(dialog().getByRole('button', { name: 'Reset all' })).toHaveCount(0);
  await close();
});

test('the keys of the shortcut outside Complot are recorded in its row, never Complot’s own', async () => {
  await show('#/settings/voice');
  const keys = row('voice', 'global-shortcut');
  const recorder = keys.locator('.settings-recorder');
  await expect(recorder).toContainText('Space');

  // Escape while recording leaves the keys as they were.
  await recorder.click();
  await expect(recorder).toHaveAttribute('data-recording', '');
  await page.keyboard.press('Escape');
  await expect(recorder).not.toHaveAttribute('data-recording', '');
  await expect(recorder).toContainText('Space');

  // Keys Complot answers to, or a key alone, are refused with the reason; it keeps listening.
  await recorder.click();
  await page.keyboard.press('Control+k');
  await expect(keys.getByRole('alert')).toHaveText('Ctrl+K is Complot’s own “Command palette”');
  await page.keyboard.press('F9');
  await expect(keys.getByRole('alert')).toHaveText(
    'Add Ctrl, Alt or Win: a key alone would be taken from every app',
  );
  await expect(recorder).toHaveAttribute('data-recording', '');

  // Keys nobody uses are taken at once.
  await page.keyboard.press('Control+Alt+Shift+F9');
  await expect(recorder).not.toHaveAttribute('data-recording', '');
  await expect(recorder).toContainText('F9');
  await expect(keys.getByRole('alert')).toHaveCount(0);
  // The pointer leaves the dialog, as a person's would: nothing under it stays hovered.
  await page.mouse.move(1, 1);
  await close();
});

test('the Git identity is the one of the config the environment names, and the email is masked', async () => {
  await show('#/settings/git');
  const name = row('git', 'name').getByRole('textbox');
  const email = row('git', 'email').getByRole('textbox');
  await expect(name).toHaveValue('Ada Example');
  // The address reads masked until the pointer or the focus is on it.
  await expect(email).toHaveValue('a…@example.com');
  await email.focus();
  await expect(email).toHaveValue('ada@example.com');
  await name.focus();
  await expect(email).toHaveValue('a…@example.com');

  // The row that changes the global config says so.
  await expect(row('git', 'name')).toContainText('This changes your global Git config');
  await name.fill('Ada Changed');
  await name.press('Enter');
  await expect.poll(() => readFileSync(gitConfig, 'utf8')).toContain('name = Ada Changed');
  expect(readFileSync(gitConfig, 'utf8')).toContain('email = ada@example.com');
  await close();
});

test('the settings go out as a file and come back through each setting’s own check', async () => {
  await show('#/settings/appearance');
  await row('appearance', 'theme').getByRole('radio', { name: 'Dark' }).click();
  await show('#/settings/privacy');
  // The file is saved where the test says, without the system's dialog.
  const saved = join(dataDir, 'exported-settings.json');
  await app.evaluate(({ BrowserWindow }, path) => {
    BrowserWindow.getAllWindows()[0]?.webContents.session.once('will-download', (_event, item) => {
      item.setSavePath(path);
    });
  }, saved);
  await row('privacy', 'settings-file').getByRole('button', { name: 'Export' }).click();
  await expect.poll(() => existsSync(saved)).toBe(true);
  const exported = JSON.parse(readFileSync(saved, 'utf8')) as {
    kind: string;
    settings: Record<string, unknown>;
  };
  expect(exported.kind).toBe('complot-settings');
  // Only what differs from the defaults is written; where the window sat is no preference.
  expect(exported.settings['appearance.theme']).toBe('dark');
  expect(Object.keys(exported.settings).some((key) => key.startsWith('workspace.'))).toBe(false);
  expect(exported.settings).not.toHaveProperty('general.language');

  // Coming back: a good value applies at once; an unknown key and a bad value are left out.
  const edited = join(dataDir, 'edited-settings.json');
  writeFileSync(
    edited,
    JSON.stringify({
      kind: 'complot-settings',
      version: 1,
      settings: {
        'appearance.theme': 'light',
        'no.such.setting': 1,
        'appearance.textSize': 'huge',
      },
    }),
  );
  const file = row('privacy', 'settings-file').locator('input[type="file"]');
  await file.setInputFiles(edited);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.getByText('1 setting imported')).toBeVisible();

  // A file of something else says so in one line, and the row comes back with a retry.
  const other = join(dataDir, 'other.json');
  writeFileSync(other, JSON.stringify({ hello: 'world' }));
  await file.setInputFiles(other);
  await expect(row('privacy', 'settings-file')).toContainText(
    'That file is not a settings file of this app',
  );
  await row('privacy', 'settings-file').getByRole('button', { name: 'Try again' }).click();
  await expect(
    row('privacy', 'settings-file').getByRole('button', { name: 'Import' }),
  ).toBeVisible();
  await close();
});

test('accounts and models show the tool in its own words, and never offer what is unrestricted', async () => {
  await show('#/settings/accounts');
  const accounts = dialog().locator('.settings-page-scroll');
  await expect(accounts).toContainText('5-hour');
  await expect(accounts).toContainText('12 %');
  await expect(accounts).toContainText('Weekly');
  await expect(accounts).toContainText('40 %');

  await show('#/settings/models');
  const models = dialog().locator('.settings-page-scroll');
  await expect(models).toContainText('New threads start with');
  await expect(models).toContainText('Mode');
  // The value that leaves every check is chosen per thread: it is not offered here.
  await expect(models).not.toContainText('Never ask');
  await close();
});

test('a link opens a page on a row, the route survives a reload, and the palette finds settings', async () => {
  await show('#/settings/about/version');
  await expect(title()).toHaveText('About');
  await expect(row('about', 'version')).toBeVisible();
  // No address, no path of the person in what diagnostics copies is checked by reading the page:
  // the About page shows folders of the throwaway data folder only.
  await expect(row('about', 'data-folder')).toContainText('complot-test-');
  // What diagnostics copies names versions and tools: no address, no folder of the person.
  await row('about', 'diagnostics').getByRole('button').click();
  const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
  expect(copied).toContain('Complot ');
  expect(copied).toContain('Tools:');
  expect(copied).not.toContain('@');
  expect(copied).not.toContain(dataDir);
  expect(copied).not.toContain('Ada');

  await page.reload();
  await page.waitForSelector('html[data-host="connected"]');
  await expect(dialog()).toBeVisible();
  await expect(title()).toHaveText('About');
  await close();
  expect(await page.evaluate('window.location.hash')).not.toContain('settings');

  // The command palette asks the same index: a row opens on its page.
  await page.keyboard.press('Control+k');
  const paletteInput = page.locator('.ui-palette input');
  await expect(paletteInput).toBeFocused();
  await paletteInput.fill('diff colors');
  const found = page.locator('.ui-palette-item', { hasText: 'Appearance · Diff colors' });
  await expect(found).toBeVisible();
  await found.click();
  await expect(dialog()).toBeVisible();
  await expect(title()).toHaveText('Appearance');
  await expect(row('appearance', 'diff-colors').locator(':focus')).toHaveCount(1);
  await close();
});

test('in a narrow window the navigation is a rail, and the search opens over it', async () => {
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setMinimumSize(320, 400);
    win?.setSize(800, 720);
  });
  await show('#/settings/appearance');
  const workspace = dialog().locator('.settings');
  await expect(workspace).toHaveAttribute('data-rail', '');
  await expect(dialog().locator('.settings-nav-item[data-page="git"]')).toHaveAttribute(
    'aria-label',
    'Git',
  );
  await dialog().locator('.settings-nav-item[data-page="git"]').click();
  await expect(title()).toHaveText('Git');

  await page.keyboard.press('Control+f');
  await expect(search()).toBeFocused();
  await search().fill('font');
  await expect(results().first()).toContainText('Font');
  await page.keyboard.press('Enter');
  await expect(title()).toHaveText('Appearance');
  await expect(workspace).not.toHaveAttribute('data-expanded', '');

  // A click on the glyph opens the field; leaving it empty folds the navigation back.
  await dialog().locator('.settings-nav-search').click();
  await expect(search()).toBeFocused();
  await expect(workspace).toHaveAttribute('data-expanded', '');
  await page.keyboard.press('Escape');
  await expect(workspace).not.toHaveAttribute('data-expanded', '');
  await expect(dialog()).toBeVisible();
  // Typing with the field folded searches at once.
  await close();
  await page.keyboard.press('Control+,');
  await expect(dialog()).toBeFocused();
  await expect(workspace).not.toHaveAttribute('data-expanded', '');
  await page.keyboard.type('prefix');
  await expect(results().first()).toContainText('Prefix');
  await close();
});

test('over fixtures: every state of an account, a project behind the scope switch, and its worktrees on Git', async () => {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(1280, 860));
  await page.evaluate("window.location.hash = '#/dev/settings'");
  const open = async (id: string): Promise<void> => {
    await close();
    await page.locator(`[data-open="${id}"]`).click();
    await expect(dialog()).toBeVisible();
  };

  // Accounts: a card per installed tool; the ones not installed fold into one row.
  await open('accounts');
  const body = dialog().locator('.settings-page-scroll');
  await expect(body).toContainText('62 % · resets');
  await expect(body).toContainText('At this pace the limit is reached around');
  // A figure that could not be read again says how old it is.
  await expect(body).toContainText('As of 2 h ago · could not be read again');
  // A signed-out tool says it once, in its driver's words, with the command that signs it in.
  await expect(body).toContainText('Run opencode auth login in a terminal');
  await expect(body).not.toContainText('Signed out');
  await expect(body).toContainText('1 tool not installed');
  // An address reads half hidden until it is asked for, and hides again.
  const address = body.locator('.acc-address[data-address]').first();
  await expect(address).toHaveAttribute('data-address', 'masked');
  await expect(address.locator('.acc-address-text')).toHaveText('a…@example.com');
  await expect(body).not.toContainText('ada@example.com');
  await address.getByRole('button', { name: 'Show address' }).click();
  await expect(address).toHaveAttribute('data-address', 'shown');
  await expect(address.locator('.acc-address-text')).toHaveText('ada@example.com');
  await address.getByRole('button', { name: 'Hide address' }).click();
  await expect(address.locator('.acc-address-text')).toHaveText('a…@example.com');

  // Models: one card with a tab per tool, each in its own words; an unrestricted value is not offered.
  await open('models');
  await expect(body).toContainText('New threads start with');
  await body.getByRole('tab', { name: 'Claude Code' }).click();
  await expect(body).toContainText('Where it is');
  await expect(body).not.toContainText('Bypass permissions');

  // Code: the project's own settings, behind the scope switch of the title line.
  await open('code');
  await expect(title()).toHaveText('Code');
  await expect(row('code', 'run-in')).toBeVisible();
  await expect(body.locator('.settings-script-row')).toHaveCount(2);
  const scope = dialog()
    .locator('.settings-page-tools')
    .getByRole('button', { name: /Project/ });
  await expect(scope).toContainText('harbor');
  await scope.click();
  await page.getByRole('menuitemradio', { name: 'lantern' }).click();
  await expect(scope).toContainText('lantern');
  await expect(body.locator('.settings-script-row')).toHaveCount(0);

  // Git: the same project's worktree settings, and the search finds them there.
  await open('git');
  await expect(body).toContainText('Worktrees of lantern');
  await expect(row('git', 'base-branch')).toBeVisible();
  await search().fill('setup script');
  await expect(results().first()).toContainText('Setup script');
  await page.keyboard.press('Enter');
  await expect(row('git', 'setup-script').locator(':focus')).toHaveCount(1);
  await close();
});
