import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockTab } from '../../../../shared/dock';
import type { ThreadContext } from '../../code/workbench';
import type { DockTabProps } from '../kinds';

interface OnDisk {
  text?: string;
  binary?: boolean;
  size?: number;
  mtime: number;
}

const mocks = vi.hoisted(() => ({
  files: new Map<string, { text?: string; binary?: boolean; size?: number; mtime: number }>(),
}));

// Drawing to text has no store to subscribe to: a store is read as it is.
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return {
    ...react,
    useSyncExternalStore: <T>(_subscribe: unknown, read: () => T): T => read(),
  };
});

// The window's own plumbing does not exist in a test: the host is a disk in memory.
vi.mock('../../../lib/bridge', () => ({ bridge: {} }));
vi.mock('../../../lib/errors', () => ({ reportError: () => undefined }));
vi.mock('../../../lib/host', () => {
  const fail = (code: string, message: string, data?: unknown): Error =>
    Object.assign(new Error(message), { code, data });
  const call = async (method: string, params: Record<string, unknown> = {}): Promise<unknown> => {
    const path = String(params.path ?? '');
    const file = mocks.files.get(path);
    const size = file?.size ?? file?.text?.length ?? 0;
    switch (method) {
      case 'files.read':
        if (file === undefined) throw fail('files.not_found', 'The file does not exist');
        if (size > 5_000_000 && params.force !== true) {
          return { kind: 'tooLarge', size, limit: 5_000_000 };
        }
        if (file.binary === true) return { kind: 'binary', size, mtime: file.mtime };
        return {
          kind: 'text',
          text: file.text ?? '',
          encoding: 'utf8',
          eol: '\n',
          size,
          mtime: file.mtime,
        };
      case 'files.stat':
        return file === undefined ? null : { path, kind: 'file', size, mtime: file.mtime };
      case 'settings.set':
        return undefined;
      default:
        throw new Error(`unexpected call: ${method}`);
    }
  };
  return { host: { call, on: () => () => undefined, onStatus: () => () => undefined } };
});

const { setSetting } = await import('../../../lib/settings');
const { documents } = await import('./documents');
const { default: FileTab } = await import('./FileTab');

const context: ThreadContext = {
  threadId: 't1',
  cwd: 'C:\\repo',
  projectId: null,
  repository: true,
};
const APP = 'C:\\repo\\src\\app.ts';

function draw(path: string | null): string {
  const tab: DockTab = { id: 'file:1', kind: 'file', state: path === null ? {} : { path } };
  const props: DockTabProps = { tab, context, request: null, remember: () => undefined };
  return renderToStaticMarkup(createElement(FileTab, props));
}

/** Resolves when the store says so: no clock involved. */
function until(ready: () => boolean): Promise<void> {
  if (ready()) return Promise.resolve();
  return new Promise((resolve) => {
    const off = documents.subscribe(() => {
      if (!ready()) return;
      off();
      resolve();
    });
  });
}

async function open(path: string, file: OnDisk | null): Promise<void> {
  if (file !== null) mocks.files.set(path, file);
  documents.open(path);
  await until(() => documents.get(path)?.phase !== 'loading');
}

/** What the tab draws for each state of a file, before any effect runs. */
describe('the file tab, as drawn', () => {
  beforeEach(async () => {
    for (const path of documents.paths()) documents.drop(path);
    mocks.files.clear();
    await setSetting('dock.wrapLines', true);
  });

  it('says so when it was opened without a file', () => {
    expect(draw(null)).toContain('No file to show');
  });

  it('shows the path relative to the folder, and the text with its tools', async () => {
    await open(APP, { text: 'const a = 1;\nconst b = 2;\n', mtime: 10 });
    const html = draw(APP);
    // The path, cut in the middle when there is no room: both ends are there.
    expect(html).toMatch(/src\/.*app\.ts/);
    expect(html).not.toContain('C:\\repo');
    expect(html).toContain('aria-label="Contents of app.ts"');
    expect(html.match(/class="dv-line"/g)).toHaveLength(3);
    for (const control of ['Edit', 'Wrap lines', 'Find', 'More']) {
      expect(html).toContain(`aria-label="${control}"`);
    }
    // Nothing unsaved: no way to save, no sign of it. No preview for code.
    expect(html).not.toContain('aria-label="Save"');
    expect(html).not.toContain('dv-dot');
    expect(html).not.toContain('aria-label="Preview"');
    expect(html).not.toContain('dv-notice');
    expect(html).not.toContain('dv-pick');
  });

  it('cuts a long path before the end of the file name, never after it', async () => {
    const notes = 'C:\\repo\\docs\\quarterly-planning-review-notes.md';
    await open(notes, { text: '# Notes\n', mtime: 10 });
    const html = draw(notes);
    // The head of the path gives way; the last 12 characters of the name always stand.
    expect(html).toContain('<span class="ui-mid-text">docs/quarterly-planning-rev</span>');
    expect(html).toContain('<span class="ui-mid-tail">iew-notes.md</span>');
  });

  it('shows unsaved edits and the way to save them', async () => {
    await open(APP, { text: 'const a = 1;\n', mtime: 10 });
    documents.edit(APP, 'const a = 2;\n');
    const html = draw(APP);
    expect(html).toContain('aria-label="Save"');
    expect(html).toContain('class="dv-dot"');
    expect(html).toContain('aria-label="Unsaved"');
    // The text shown is what was typed.
    expect(html).toContain('const a = 2;');
  });

  it('asks what to do when the disk changed under unsaved edits', async () => {
    await open(APP, { text: 'one\n', mtime: 10 });
    documents.edit(APP, 'mine\n');
    mocks.files.set(APP, { text: 'theirs\n', mtime: 99 });
    await documents.check(APP);
    const html = draw(APP);
    expect(html).toContain('This file changed on disk while you were editing');
    expect(html).toContain('>Reload</span></button>');
    expect(html).toContain('>Keep mine</span></button>');
    expect(html).toContain('mine');
    expect(html).not.toContain('theirs');
  });

  it('keeps a deleted file open with its edits and says so', async () => {
    await open(APP, { text: 'one\n', mtime: 10 });
    documents.edit(APP, 'mine\n');
    mocks.files.delete(APP);
    await documents.check(APP);
    const html = draw(APP);
    expect(html).toContain('This file was deleted on disk. Saving writes it again.');
    expect(html).toContain('>Discard edits</span></button>');
    expect(html).toContain('aria-label="Save"');
  });

  it('names what cannot be shown as text, with the one thing to do', async () => {
    const binary = 'C:\\repo\\data.bin';
    await open(binary, { binary: true, size: 2048, mtime: 10 });
    const notText = draw(binary);
    expect(notText).toContain('This file is not text');
    expect(notText).toContain('>Open with its default app</span></button>');
    // What does not apply does not exist.
    for (const control of ['Edit', 'Wrap lines', 'Find', 'Save']) {
      expect(notText).not.toContain(`aria-label="${control}"`);
    }

    const large = 'C:\\repo\\dump.sql';
    await open(large, { text: 'x', size: 9_000_000, mtime: 10 });
    const tooLarge = draw(large);
    expect(tooLarge).toContain('This file is 8.6 MB');
    expect(tooLarge).toContain('>Load anyway</span></button>');
  });

  it('offers to close the tab of a file that no longer exists, beside Retry', async () => {
    const gone = 'C:\\repo\\gone.ts';
    await open(gone, null);
    const missing = draw(gone);
    expect(missing).toContain('This file no longer exists');
    expect(missing).toMatch(/>Close<\/span><\/button>.*>Retry<\/span><\/button>/s);
  });

  it('opens Markdown to be read, its source a press away', async () => {
    const notes = 'C:\\repo\\docs\\notes.md';
    await open(notes, { text: '# Notes\n\nSome **text**.\n', mtime: 10 });
    const html = draw(notes);
    expect(html).toMatch(
      /aria-label="Preview"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*aria-label="Preview"/,
    );
    expect(html).not.toContain('# Notes');
    expect(html).toContain('<strong');
  });

  it('shows a picture as a picture: no text tools', () => {
    const html = draw('C:\\repo\\assets\\logo.png');
    expect(html).toMatch(/assets\/.*logo\.png/);
    for (const control of ['Edit', 'Wrap lines', 'Find', 'Preview']) {
      expect(html).not.toContain(`aria-label="${control}"`);
    }
    expect(html).toContain('aria-label="More"');
  });
});
