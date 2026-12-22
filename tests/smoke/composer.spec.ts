import { type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { launchApp, removeDir, tempDataDir } from '../../scripts/lib/app.ts';

/**
 * The composer in the real built app, on its page of fixtures (`#/dev/composer`):
 * keys, chips, drafts, the trigger menus, the controls each tool brings, the
 * confirmation before an unrestricted value, and what a keystroke costs in a
 * 20,000-character draft. The page runs on fixtures held in memory: no tool is
 * started. Clipboard events carry a clipboard of the page's own, so the
 * person's clipboard is never read or replaced.
 */

test.describe.configure({ mode: 'serial' });

let app: ElectronApplication | undefined;
let page: Page;
let dataDir = '';

const NEWLINE = String.fromCharCode(10);

test.beforeAll(async () => {
  dataDir = tempDataDir();
  ({ app, page } = await launchApp({ dataDir }));
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.unmaximize();
    win?.setSize(1100, 900);
    win?.center();
  });
  await page.evaluate(`window.location.hash = '#/dev/composer'`);
  await page.locator('[data-specimen="live"] .composer-editor').waitFor();
});

test.afterAll(async () => {
  await app?.close().catch(() => undefined);
  if (dataDir !== '') removeDir(dataDir);
});

const specimen = (id: string): Locator => page.locator(`[data-specimen="${id}"]`);
const editor = (id: string): Locator => specimen(id).locator('.composer-editor');
const chips = (id: string): Locator => editor(id).locator('[data-chip]');
/** What is attached: a tile each, in the row over the text. */
const tiles = (id: string): Locator => specimen(id).locator('.composer-attached .ui-tile');
const control = (id: string, name: string): Locator =>
  specimen(id).locator(`[data-control="${name}"]`);
const triggerMenu = (): Locator => page.locator('.composer-trigger');
const rows = (): Locator => triggerMenu().getByRole('option');
const log = (): Locator => page.locator('[data-log] li');

const ROOT = (id: string): string =>
  `document.querySelector('[data-specimen="${id}"] .composer-editor')`;

/** The editor's document as text, each chip as its name in brackets. */
async function read(id: string): Promise<string> {
  return (await page.evaluate(`(() => {
    let out = '';
    for (const node of ${ROOT(id)}.childNodes) {
      if (node.nodeType === 3) out += node.data;
      else if (node.nodeType === 1 && node.hasAttribute('data-chip')) {
        out += '[' + (node.querySelector('.composer-chip-label')?.textContent ?? '') + ']';
      }
    }
    return out;
  })()`)) as string;
}

/** Puts the caret at the end of a specimen's editor. */
async function focus(id: string): Promise<void> {
  await specimen(id).evaluate((element) => element.scrollIntoView({ block: 'center' }));
  await editor(id).click();
  await page.keyboard.press('Control+End');
}

async function empty(id: string): Promise<void> {
  await focus(id);
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await expect(editor(id)).toHaveAttribute('data-empty', '');
}

/** Copies or cuts the selection into the page's own clipboard. */
async function copy(id: string, kind: 'copy' | 'cut' = 'copy'): Promise<string> {
  return (await page.evaluate(`(() => {
    const data = new DataTransfer();
    ${ROOT(id)}.dispatchEvent(
      new ClipboardEvent('${kind}', { clipboardData: data, bubbles: true, cancelable: true }),
    );
    window.__clip = data;
    return data.getData('text/plain');
  })()`)) as string;
}

/** Pastes the page's own clipboard, or the text given. */
async function paste(id: string, text?: string): Promise<void> {
  await page.evaluate(`(() => {
    let data = window.__clip;
    const text = ${JSON.stringify(text ?? null)};
    if (text !== null) {
      data = new DataTransfer();
      data.setData('text/plain', text);
    }
    ${ROOT(id)}.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  })()`);
}

/** Hands a small picture to the composer, pasted into the editor or dropped on the card. */
async function givePicture(id: string, how: 'paste' | 'drop', name: string): Promise<void> {
  await page.evaluate(`(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 8;
    canvas.height = 8;
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const data = new DataTransfer();
    data.items.add(new File([blob], ${JSON.stringify(name)}, { type: 'image/png' }));
    const root = ${ROOT(id)};
    if (${JSON.stringify(how)} === 'paste') {
      root.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    } else {
      root.closest('.composer-card').dispatchEvent(
        new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }),
      );
    }
  })()`);
}

test('Enter sends, Shift+Enter breaks the line, Up recalls, undo and redo, Escape blurs', async () => {
  await focus('live');
  await page.keyboard.type('first line');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('second');
  expect(await read('live')).toBe(`first line${NEWLINE}second`);
  await expect(log().filter({ hasText: 'send (' })).toHaveCount(0);
  // The draft is reported upward once the typing rests.
  await expect(log().filter({ hasText: 'draft of live: 17 characters' })).toHaveCount(1);

  await page.keyboard.press('Enter');
  await expect(editor('live')).toHaveAttribute('data-empty', '');
  await expect(log().filter({ hasText: 'send (auto): first line' })).toHaveCount(1);
  await expect(editor('live')).toBeFocused();

  // Up in an empty editor brings the last message back; Down leaves it again.
  await page.keyboard.press('ArrowUp');
  expect(await read('live')).toBe(`first line${NEWLINE}second`);

  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await expect(editor('live')).toHaveAttribute('data-empty', '');
  await page.keyboard.press('Control+z');
  expect(await read('live')).toBe(`first line${NEWLINE}second`);
  await page.keyboard.press('Control+y');
  expect(await read('live')).toBe('');

  await page.keyboard.press('Escape');
  await expect(editor('live')).not.toBeFocused();
});

test('an input method composes in place and commits once', async () => {
  await empty('tool-claude');
  await page.keyboard.type('a ');
  // A run of typing is one step of the history: a pause ends the run.
  await page.waitForTimeout(1100);
  const client = await page.context().newCDPSession(page);
  try {
    for (const text of ['n', 'に', 'にh', 'にほ', 'にほn', 'にほん']) {
      await client.send('Input.imeSetComposition', {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
      });
    }
    // While it composes, the page shows the composition where the caret was.
    await expect(editor('tool-claude')).toHaveText('a にほん');
    await client.send('Input.insertText', { text: '日本' });
  } finally {
    await client.detach();
  }
  expect(await read('tool-claude')).toBe('a 日本');
  await page.waitForTimeout(1100);
  await page.keyboard.type(' b');
  expect(await read('tool-claude')).toBe('a 日本 b');
  // The composition is one step of the history, not one per keystroke of it.
  await page.keyboard.press('Control+z');
  expect(await read('tool-claude')).toBe('a 日本');
  await page.keyboard.press('Control+z');
  expect(await read('tool-claude')).toBe('a ');
  await page.keyboard.press('Control+y');
  expect(await read('tool-claude')).toBe('a 日本');
  await empty('tool-claude');
});

test('the setting swaps Enter and Shift+Enter', async () => {
  const setSendKey = async (value: 'enter' | 'shiftEnter'): Promise<void> => {
    await page.keyboard.press('Control+,');
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await settings
      .getByRole('radiogroup', { name: 'Send with' })
      .getByRole('radio', { name: value === 'enter' ? 'Enter' : 'Shift+Enter', exact: true })
      .click();
    await page.keyboard.press('Escape');
    await expect(settings).toBeHidden();
  };
  await setSendKey('shiftEnter');
  await page.getByRole('button', { name: 'Clear log' }).click();

  await empty('live');
  await page.keyboard.type('one');
  await page.keyboard.press('Enter');
  await page.keyboard.type('two');
  expect(await read('live')).toBe(`one${NEWLINE}two`);
  await expect(log().filter({ hasText: 'send (' })).toHaveCount(0);
  await page.keyboard.press('Shift+Enter');
  await expect(editor('live')).toHaveAttribute('data-empty', '');
  await expect(log().filter({ hasText: 'send (auto): one' })).toHaveCount(1);

  await setSendKey('enter');
});

test('@ lists files as you type and inserts a chip that is deleted, copied and pasted whole', async () => {
  await page.getByRole('button', { name: 'Clear log' }).click();
  await empty('live');
  await page.keyboard.type('Look at @comp');
  await expect(triggerMenu()).toBeVisible();
  await expect(rows().first()).toContainText('composer');
  await expect(rows().first()).toHaveAttribute('data-highlighted', '');
  // The list never takes the caret: typing goes on narrowing it.
  await expect(editor('live')).toBeFocused();
  await page.keyboard.type('oser.c');
  await expect(rows().first()).toContainText('composer.css');
  await expect(rows().first()).toContainText('src/renderer/features/composer');

  await page.keyboard.press('Enter');
  await expect(triggerMenu()).toBeHidden();
  await expect(chips('live')).toHaveCount(1);
  expect(await read('live')).toBe('Look at [composer.css] ');
  await expect(log().filter({ hasText: 'send (' })).toHaveCount(0);

  // One Backspace takes the space, the next takes the chip as a unit.
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await expect(chips('live')).toHaveCount(0);
  expect(await read('live')).toBe('Look at ');
  // A run of deleting is one step back.
  await page.keyboard.press('Control+z');
  await expect(chips('live')).toHaveCount(1);
  expect(await read('live')).toBe('Look at [composer.css] ');

  // Copy and paste keep the chip a chip; as plain text it is its path.
  await page.keyboard.press('Control+a');
  const plain = await copy('live');
  expect(plain).toContain('src/renderer/features/composer/composer.css');
  await page.keyboard.press('Control+End');
  await paste('live');
  await expect(chips('live')).toHaveCount(2);
  expect(await read('live')).toBe('Look at [composer.css] Look at [composer.css] ');

  // Cut takes text and chips out together.
  await page.keyboard.press('Control+a');
  await copy('live', 'cut');
  await expect(editor('live')).toHaveAttribute('data-empty', '');
  await expect(chips('live')).toHaveCount(0);

  // Escape closes the list and leaves what was typed.
  await page.keyboard.type('@core');
  await expect(triggerMenu()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(triggerMenu()).toBeHidden();
  await expect(editor('live')).toBeFocused();
  expect(await read('live')).toBe('@core');
});

test('/ lists the commands of the app and of the tool, filters, and runs or inserts one', async () => {
  await page.getByRole('button', { name: 'Clear log' }).click();
  await empty('live');
  await page.keyboard.type('/');
  await expect(triggerMenu()).toBeVisible();
  await expect(rows().first()).toContainText('New thread');
  await expect(rows().filter({ hasText: '/compact' })).toHaveCount(1);

  await page.keyboard.type('rev');
  await expect(rows()).toHaveCount(2);
  await expect(rows().first()).toContainText('/review');
  await page.keyboard.press('ArrowDown');
  await expect(rows().nth(1)).toHaveAttribute('data-highlighted', '');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  // A tool's own command stays in the text, for the tool to read.
  expect(await read('live')).toBe('/review ');
  await expect(triggerMenu()).toBeHidden();

  // An app command runs and leaves no text behind.
  await empty('live');
  await page.keyboard.type('/new');
  await expect(rows().first()).toContainText('New thread');
  await page.keyboard.press('Enter');
  await expect(log().filter({ hasText: 'command thread.new' })).toHaveCount(1);
  await expect(editor('live')).toHaveAttribute('data-empty', '');

  // The + menu reaches the same list without typing.
  await control('live', 'add').click();
  await page.getByRole('menuitem', { name: 'Commands' }).click();
  await expect(triggerMenu()).toBeVisible();
  await expect(rows().first()).toContainText('New thread');
  await expect(editor('live')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(triggerMenu()).toBeHidden();

  // And to the files: it types the @ for you.
  await control('live', 'add').click();
  await page.getByRole('menuitem', { name: 'Mention a file' }).click();
  await expect(triggerMenu()).toBeVisible();
  await expect(editor('live')).toBeFocused();
  expect(await read('live')).toBe('@');
  await page.keyboard.type('doc');
  await expect(rows().first()).toContainText('doc.ts');
  await page.keyboard.press('Escape');
  await empty('live');
});

test('a long paste folds into a chip and opens back; a picture and a file are tiles over the text', async () => {
  const long = Array.from({ length: 120 }, (_, index) => `line ${index} ${'x'.repeat(72)}`).join(
    NEWLINE,
  );
  expect(long.length).toBeGreaterThan(8000);
  await empty('tool-claude');
  await paste('tool-claude', 'short text');
  expect(await read('tool-claude')).toBe('short text');
  await paste('tool-claude', long);
  await expect(chips('tool-claude')).toHaveCount(1);
  expect(await read('tool-claude')).toBe('short text[Pasted text]');
  await chips('tool-claude').getByRole('button', { name: 'Expand' }).click();
  await expect(chips('tool-claude')).toHaveCount(0);
  expect(await read('tool-claude')).toBe(`short text${long}`);

  await empty('tool-claude');
  await givePicture('tool-claude', 'paste', 'image.png');
  await expect(tiles('tool-claude')).toHaveCount(1);
  await expect(tiles('tool-claude').locator('img')).toHaveCount(1);
  await expect(tiles('tool-claude')).toHaveAttribute('data-kind', 'picture');
  // The text is not touched, and the tile's own cross takes the picture out.
  expect(await read('tool-claude')).toBe('');
  await tiles('tool-claude').hover();
  await tiles('tool-claude')
    .getByRole('button', { name: /^Remove / })
    .click();
  await expect(tiles('tool-claude')).toHaveCount(0);

  // A dropped file is a tile with its name; the message that is sent opens with it.
  await empty('live');
  await page.getByRole('button', { name: 'Clear log' }).click();
  await page.evaluate(`(() => {
    const data = new DataTransfer();
    data.items.add(new File(['notes'], 'notes.txt', { type: 'text/plain' }));
    ${ROOT('live')}.closest('.composer-card').dispatchEvent(
      new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }),
    );
  })()`);
  await expect(tiles('live')).toHaveCount(1);
  await expect(tiles('live')).toHaveAttribute('data-kind', 'file');
  await expect(tiles('live')).toContainText('notes.txt');
  expect(await read('live')).toBe('');
  await expect(editor('live')).toBeFocused();
  await page.keyboard.type('is the list');
  await page.keyboard.press('Enter');
  await expect(log().filter({ hasText: 'send (auto): notes.txt is the list' })).toHaveCount(1);
  await expect(tiles('live')).toHaveCount(0);
  await empty('tool-claude');
});

test('a tool that does not look at pictures is given them all the same, dropped or picked', async () => {
  await specimen('tool-grok').evaluate((element) => element.scrollIntoView({ block: 'center' }));
  // It gets the picture as its path (its driver decides the form): nothing is refused here.
  await givePicture('tool-grok', 'drop', 'diagram.png');
  await expect(tiles('tool-grok')).toHaveCount(1);
  await expect(tiles('tool-grok')).toHaveAttribute('data-kind', 'picture');
  await expect(specimen('tool-grok').locator('.composer-note')).toHaveCount(0);
  await tiles('tool-grok').hover();
  await tiles('tool-grok')
    .getByRole('button', { name: /^Remove / })
    .click();
  await expect(tiles('tool-grok')).toHaveCount(0);

  // Pictures and videos have their own button in the row, for every tool; `+` keeps any file.
  await expect(control('tool-grok', 'attach')).toBeVisible();
  await expect(control('tool-claude', 'attach')).toBeVisible();
  await control('tool-grok', 'add').click();
  await expect(page.getByRole('menuitem', { name: 'Attach files' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Attach pictures and videos' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  // The menu leaves with a short transition; the next press comes once it is gone.
  await expect(page.getByRole('menu')).toHaveCount(0);
});

test('each thread keeps its own draft, chips included', async () => {
  await empty('threads');
  await page.keyboard.type('See @core');
  await expect(rows().first()).toContainText('core.ts');
  await page.keyboard.press('Enter');
  await page.keyboard.type('and the rest');
  const first = await read('threads');
  expect(first).toBe('See [core.ts] and the rest');

  await specimen('threads').getByRole('radio', { name: 'Thread two' }).click();
  await expect(editor('threads')).toHaveAttribute('data-empty', '');
  await editor('threads').click();
  await page.keyboard.type('the other thread');

  await specimen('threads').getByRole('radio', { name: 'Thread one' }).click();
  await expect(chips('threads')).toHaveCount(1);
  expect(await read('threads')).toBe(first);
  await specimen('threads').getByRole('radio', { name: 'Thread two' }).click();
  expect(await read('threads')).toBe('the other thread');
});

test('the row is built from what each tool reports, in the tool’s own words', async () => {
  // One access control and an effort control.
  await expect(control('tool-claude', 'model')).toContainText('Fable 5.2');
  await expect(control('tool-claude', 'model')).toContainText('High');
  await expect(control('tool-claude', 'permissionMode')).toHaveText('Manual');
  await expect(control('tool-claude', 'context')).toBeVisible();
  await expect(control('tool-claude', 'more')).toHaveCount(0);

  // Two access controls.
  await expect(control('tool-codex', 'model')).toContainText('GPT-5.3-Codex');
  await expect(control('tool-codex', 'approvalPolicy')).toHaveText('Untrusted');
  await expect(control('tool-codex', 'sandbox')).toHaveText('Workspace write');

  // Its own noun in place of effort, and one more control in the overflow.
  await expect(control('tool-opencode', 'model')).toContainText('Atlas Medium');
  await expect(control('tool-opencode', 'permissionMode')).toHaveText('Ask first');
  await expect(control('tool-opencode', 'context')).toHaveCount(0);
  await control('tool-opencode', 'more').click();
  await expect(page.getByRole('menuitem', { name: 'Agent' })).toBeVisible();
  await page.keyboard.press('Escape');

  // No effort levels, and it cannot ask before it acts.
  await expect(control('tool-grok', 'model')).toHaveText('Grok Code Fast 1');
  await expect(control('tool-grok', 'no-approvals')).toBeVisible();

  // The value says how careful it is.
  await expect(control('elevated', 'permissionMode')).not.toHaveAttribute('data-tone');
  await expect(control('unrestricted', 'approvalPolicy')).toHaveAttribute('data-tone', 'warn');
  await expect(control('unrestricted', 'sandbox')).toHaveAttribute('data-tone', 'warn');
  await expect(control('tool-claude', 'permissionMode')).not.toHaveAttribute('data-tone');

  // A value that cannot be picked says why under the pointer, and stays unpicked.
  await control('unavailable', 'permissionMode').click();
  const off = page.getByRole('menuitemradio', { name: 'Auto', exact: true });
  await expect(off).toHaveAttribute('aria-disabled', 'true');
  await off.hover();
  await expect(page.locator('.ui-tip')).toContainText(
    'Auto mode is turned off in the settings of this tool',
  );
  await page.keyboard.press('Escape');
  await expect(control('unavailable', 'permissionMode')).toHaveText('Manual');

  // The picker: the tool's models, the current one checked, its effort under its own noun.
  await control('tool-codex', 'model').click();
  const picker = page.locator('.composer-picker');
  await expect(picker.getByRole('combobox')).toBeFocused();
  await expect(picker.locator('[data-option][aria-selected="true"]')).toHaveText('GPT-5.3-Codex');
  await expect(picker).toContainText('Reasoning effort');
  await picker.locator('[data-value="high"]').click();
  await expect(control('tool-codex', 'model')).toContainText('High');
  // Three models: nothing to search, the field keeps the keyboard and is not drawn.
  await expect(picker.locator('.ui-menu-filter')).toHaveCount(0);
  await picker.locator('[data-option]', { hasText: 'GPT-5.3-Codex-Mini' }).click();
  await expect(picker).toBeHidden();
  await expect(control('tool-codex', 'model')).toContainText('GPT-5.3-Codex-Mini');

  // Narrow: marks and glyphs, the words gone.
  await expect(control('w360-codex', 'model')).toHaveText('');
  await expect(control('w360-codex', 'sandbox')).toHaveText('');
  // In between it sheds only what does not fit beside attach, the microphone and Send: the words
  // of two access controls go before the model's name does, and those of one stay.
  await expect(control('w560-codex', 'sandbox')).toHaveText('');
  await expect(control('w560-codex', 'model')).toHaveText('GPT-5.3-Codex');
  await expect(control('w560-claude', 'permissionMode')).toHaveText('Manual');
  await expect(control('w560-claude', 'model')).toContainText('High');
  await expect(control('w736-codex', 'sandbox')).toHaveText('Workspace write');
  await expect(control('w736-codex', 'model')).toContainText('Medium');
  // Nothing of the row runs past its end, at any width.
  for (const id of ['w360-codex', 'w480-codex', 'w560-codex', 'w736-codex']) {
    const foot = specimen(id).locator('.composer-foot');
    expect(await foot.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  }
});

test('an unrestricted value asks first, once per thread', async () => {
  const dialog = page.getByRole('alertdialog');
  const pick = async (id: string, name: string, value: string): Promise<void> => {
    await control(id, name).click();
    await page.getByRole('menuitemradio', { name: value, exact: true }).click();
  };

  await pick('tool-codex', 'sandbox', 'Full access');
  await expect(dialog).toContainText('Switch sandbox to “Full access”?');
  await expect(dialog).toContainText('Codex will be able to run any command');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await expect(control('tool-codex', 'sandbox')).toHaveText('Workspace write');

  await pick('tool-codex', 'sandbox', 'Full access');
  await dialog.getByRole('button', { name: 'Use “Full access”' }).click();
  await expect(dialog).toBeHidden();
  await expect(control('tool-codex', 'sandbox')).toHaveText('Full access');
  await expect(control('tool-codex', 'sandbox')).toHaveAttribute('data-tone', 'warn');

  // The same thread was asked already.
  await pick('tool-codex', 'approvalPolicy', 'Never');
  await expect(dialog).toBeHidden();
  await expect(control('tool-codex', 'approvalPolicy')).toHaveText('Never');

  // An elevated value never asks; another thread is asked again.
  await pick('tool-claude', 'permissionMode', 'Accept edits');
  await expect(dialog).toBeHidden();
  await expect(control('tool-claude', 'permissionMode')).toHaveText('Accept edits');
  await pick('tool-claude', 'permissionMode', 'Bypass permissions');
  await expect(dialog).toContainText('Switch permission mode to “Bypass permissions”?');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(control('tool-claude', 'permissionMode')).toHaveText('Accept edits');
});

test('while a turn runs: Stop when empty, queue or steer with text', async () => {
  await expect(control('running', 'stop')).toBeVisible();
  await expect(control('running', 'send')).toHaveCount(0);
  // A tool that can be steered offers both; one that cannot only queues.
  await expect(control('running-text', 'send-options')).toBeVisible();
  await expect(control('running-queue', 'send')).toHaveAttribute('data-kind', 'queue');
  await expect(control('running-queue', 'send-options')).toHaveCount(0);
  await expect(control('waiting', 'send')).toHaveAttribute('data-kind', 'queue');

  // A send that fails gives the message back.
  await control('send-fails', 'send').click();
  await expect(specimen('send-fails').locator('.composer')).toHaveAttribute(
    'data-state',
    'sending',
  );
  await expect(editor('send-fails')).toHaveAttribute('data-empty', '');
  await expect.poll(() => read('send-fails'), { timeout: 5000 }).toBe('Also run the smoke tests');
  await page.getByRole('alert').getByRole('button', { name: 'Close' }).click();

  // Nothing to send to: the reason and the one action that fixes it.
  await expect(specimen('signed-out')).toContainText('Antigravity is signed out');
  await expect(control('signed-out', 'fix')).toHaveText('Sign in');
});

interface Latency {
  readonly handle: readonly number[];
  readonly frame: readonly number[];
}

const median = (values: readonly number[]): number =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? Number.NaN;
const p95 = (values: readonly number[]): number =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length * 0.95)] ?? Number.NaN;
const ms = (value: number): string => `${value.toFixed(1)} ms`;

/**
 * Types into a specimen and reports, per key: `handle`, from the key going
 * down until the editor's own work and the layout it caused are done; and
 * `frame`, from the key going down until the frame that shows it was drawn.
 */
async function typingLatency(id: string, keys: number): Promise<Latency> {
  await page.evaluate(`(() => {
    const root = ${ROOT(id)};
    const out = { handle: [], frame: [] };
    window.__latency = out;
    let down = 0;
    const onDown = () => { down = performance.now(); };
    const onInput = () => {
      // The editor's handler ran before this one. Reading a size settles the layout it left.
      void root.offsetHeight;
      const start = down;
      out.handle.push(performance.now() - start);
      requestAnimationFrame(() => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => out.frame.push(performance.now() - start);
        channel.port2.postMessage(0);
      });
    };
    window.addEventListener('keydown', onDown, true);
    document.addEventListener('beforeinput', onInput);
    window.__latencyOff = () => {
      window.removeEventListener('keydown', onDown, true);
      document.removeEventListener('beforeinput', onInput);
    };
  })()`);
  await page.keyboard.type('the quick brown fox jumps over it '.repeat(4).slice(0, keys), {
    delay: 25,
  });
  await page.waitForTimeout(100);
  return (await page.evaluate(`(() => {
    window.__latencyOff();
    return window.__latency;
  })()`)) as Latency;
}

test('typing stays instant in a 20,000-character draft', async () => {
  const line = `${'the quick brown fox jumps over the lazy dog and runs on to the end of it'.padEnd(79, '.')}`;
  const draft = Array.from({ length: 250 }, () => line).join(NEWLINE);
  expect(draft.length).toBe(250 * 79 + 249);

  // An empty editor first: the cost of the machine and of the measurement itself.
  await empty('tool-claude');
  const base = await typingLatency('tool-claude', 60);
  await empty('tool-claude');

  await paste('tool-claude', draft);
  await chips('tool-claude').getByRole('button', { name: 'Expand' }).click();
  await expect(chips('tool-claude')).toHaveCount(0);
  expect((await read('tool-claude')).length).toBe(draft.length);

  await page.keyboard.press('Control+End');
  const atEnd = await typingLatency('tool-claude', 60);
  await page.keyboard.press('Control+Home');
  const atStart = await typingLatency('tool-claude', 60);
  expect((await read('tool-claude')).length).toBe(draft.length + 120);

  const report = [
    `empty draft:        handle ${ms(median(base.handle))} median, ${ms(p95(base.handle))} p95; frame ${ms(median(base.frame))} median, ${ms(p95(base.frame))} p95`,
    `20,000 chars, end:   handle ${ms(median(atEnd.handle))} median, ${ms(p95(atEnd.handle))} p95; frame ${ms(median(atEnd.frame))} median, ${ms(p95(atEnd.frame))} p95`,
    `20,000 chars, start: handle ${ms(median(atStart.handle))} median, ${ms(p95(atStart.handle))} p95; frame ${ms(median(atStart.frame))} median, ${ms(p95(atStart.frame))} p95`,
  ].join(NEWLINE);
  process.stdout.write(`${NEWLINE}typing latency over 60 keys each${NEWLINE}${report}${NEWLINE}`);
  test.info().annotations.push({ type: 'typing latency', description: report });

  expect(atEnd.handle.length).toBe(60);
  expect(atStart.handle.length).toBe(60);
  // A key is handled and laid out well inside one frame, wherever the caret is.
  expect(median(atEnd.handle)).toBeLessThan(8);
  expect(median(atStart.handle)).toBeLessThan(8);
  // And it is on screen within two frames of a 60 Hz display.
  expect(median(atEnd.frame)).toBeLessThan(34);
  expect(median(atStart.frame)).toBeLessThan(34);
  await empty('tool-claude');
});
