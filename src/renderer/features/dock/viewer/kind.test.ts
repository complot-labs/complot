import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DockTab } from '../../../../shared/dock';
import type { ThreadContext } from '../../code/workbench';

const mocks = vi.hoisted(() => ({
  confirm:
    vi.fn<(options: { title: string; body?: string; confirmLabel: string }) => Promise<boolean>>(),
  call: vi.fn<(method: string, params?: unknown) => Promise<unknown>>(),
}));

// The window's own plumbing does not exist in a test.
vi.mock('../../../lib/host', () => ({ host: { call: mocks.call, on: () => () => undefined } }));
vi.mock('../../../lib/errors', () => ({ reportError: () => undefined }));
vi.mock('../../../ui/ConfirmDialog', () => ({ confirm: mocks.confirm }));

const { documents } = await import('./documents');
const { fileKind, pathOf, routeFile } = await import('./kind');

const context: ThreadContext = {
  threadId: 't1',
  cwd: 'C:\\repo',
  projectId: null,
  repository: true,
};

const tab = (id: string, state: Record<string, unknown>): DockTab => ({ id, kind: 'file', state });
const clean = (): boolean => false;

describe('which tab shows a file that was asked for', () => {
  it('opens a new tab for a file that is not open, with its absolute path', () => {
    expect(
      routeFile({ kind: 'file', path: 'src/app.ts', line: 12, column: 3 }, [], context, clean),
    ).toEqual({ state: { path: 'C:\\repo\\src\\app.ts', line: 12, column: 3 } });
    expect(routeFile({ kind: 'file', path: 'src\\app.ts' }, [], context, clean)).toEqual({
      state: { path: 'C:\\repo\\src\\app.ts' },
    });
    expect(
      routeFile({ kind: 'file', path: 'README.md', preview: true }, [], context, clean),
    ).toEqual({ state: { path: 'C:\\repo\\README.md', preview: true } });
    // Nothing a tab could keep that is not plain data.
    const route = routeFile(
      { kind: 'file', path: 'a.ts', line: 0, column: 'x' },
      [],
      context,
      clean,
    );
    expect(route).toEqual({ state: { path: 'C:\\repo\\a.ts' } });
  });

  it('uses the tab that already shows the file, whatever the spelling', () => {
    const tabs = [tab('file:1', { path: 'C:\\repo\\src\\app.ts', line: 40 })];
    expect(
      routeFile({ kind: 'file', path: 'c:/REPO/src/app.ts', line: 7 }, tabs, context, clean),
    ).toEqual({ tabId: 'file:1', remember: { line: 7, preview: undefined } });
    // Asked again without a line: it stays where it was.
    expect(
      routeFile({ kind: 'file', path: 'src/app.ts', preview: true }, tabs, context, clean),
    ).toEqual({ tabId: 'file:1', remember: {} });
  });

  it('a request that is not a passing look makes a preview tab stay', () => {
    const tabs = [tab('file:1', { path: 'C:\\repo\\src\\app.ts', preview: true })];
    const route = routeFile({ kind: 'file', path: 'src/app.ts' }, tabs, context, clean);
    expect(route).toEqual({ tabId: 'file:1', remember: { preview: undefined } });
    // …and a passing look at it leaves it a preview.
    expect(
      routeFile({ kind: 'file', path: 'src/app.ts', preview: true }, tabs, context, clean),
    ).toEqual({ tabId: 'file:1', remember: {} });
  });

  it('a passing look takes over the preview tab, unless it holds unsaved edits', () => {
    const tabs = [
      tab('file:1', { path: 'C:\\repo\\a.ts' }),
      tab('file:2', { path: 'C:\\repo\\b.ts', preview: true, line: 90 }),
    ];
    const request = { kind: 'file', path: 'c.ts', preview: true };
    expect(routeFile(request, tabs, context, clean)).toEqual({
      tabId: 'file:2',
      // The line kept for the old file means nothing in the new one.
      remember: { path: 'C:\\repo\\c.ts', line: undefined, column: undefined, preview: true },
    });
    const dirty = (path: string): boolean => path === 'C:\\repo\\b.ts';
    expect(routeFile(request, tabs, context, dirty)).toEqual({
      state: { path: 'C:\\repo\\c.ts', preview: true },
    });
    // A request that is not a preview never takes over a tab.
    expect(routeFile({ kind: 'file', path: 'c.ts' }, tabs, context, clean)).toEqual({
      state: { path: 'C:\\repo\\c.ts' },
    });
  });

  it('cannot place a relative path while the workspace has no folder', () => {
    const preparing = { ...context, cwd: null };
    expect(routeFile({ kind: 'file', path: 'src/app.ts' }, [], preparing, clean)).toBeNull();
    expect(routeFile({ kind: 'file', path: 'D:\\x\\y.ts' }, [], preparing, clean)).toEqual({
      state: { path: 'D:\\x\\y.ts' },
    });
    expect(routeFile({ kind: 'file' }, [], context, clean)).toBeNull();
  });

  it('reads the file of a tab', () => {
    expect(pathOf(tab('file:1', { path: 'C:\\repo\\a.ts' }))).toBe('C:\\repo\\a.ts');
    expect(pathOf(tab('file:1', {}))).toBeNull();
    expect(pathOf(tab('file:1', { path: 7 }))).toBeNull();
  });
});

describe('closing a file tab', () => {
  const path = 'C:\\repo\\src\\app.ts';
  const open = tab('file:1', { path });

  beforeEach(async () => {
    mocks.confirm.mockReset();
    mocks.call.mockReset();
    mocks.call.mockImplementation(async (method) => {
      if (method === 'files.read') {
        return { kind: 'text', text: 'one\n', encoding: 'utf8', eol: '\n', size: 4, mtime: 10 };
      }
      throw new Error(`unexpected call: ${method}`);
    });
    documents.drop(path);
    documents.open(path);
    await new Promise<void>((resolve) => {
      const off = documents.subscribe(() => {
        if (documents.get(path)?.phase !== 'text') return;
        off();
        resolve();
      });
    });
  });

  it('closes a clean file without a question and forgets its text', async () => {
    expect(await fileKind.extra.beforeClose?.(open, context)).toBe(true);
    expect(mocks.confirm).not.toHaveBeenCalled();
    fileKind.extra.afterClose?.(open, context);
    expect(documents.get(path)).toBeUndefined();
  });

  it('asks before unsaved edits are lost, names the file, and keeps the tab on "Cancel"', async () => {
    documents.edit(path, 'mine\n');
    mocks.confirm.mockResolvedValueOnce(false);
    expect(await fileKind.extra.beforeClose?.(open, context)).toBe(false);
    expect(mocks.confirm).toHaveBeenCalledTimes(1);
    const asked = mocks.confirm.mock.calls[0]?.[0];
    expect(asked?.title).toContain('app.ts');
    expect(asked?.body).toMatch(/not saved.* cannot be undone/);
    expect(asked?.confirmLabel).toBe('Discard');
    // Nothing was dropped.
    expect(documents.get(path)?.draft).toBe('mine\n');

    mocks.confirm.mockResolvedValueOnce(true);
    expect(await fileKind.extra.beforeClose?.(open, context)).toBe(true);
    fileKind.extra.afterClose?.(open, context);
    expect(documents.isDirty(path)).toBe(false);
    expect(documents.get(path)).toBeUndefined();
  });

  it('is the kind the panel expects: several tabs, none by itself, not in the add menu', () => {
    expect(fileKind.seam.id).toBe('file');
    expect(fileKind.extra).toMatchObject({ multiple: true, home: false, addable: false });
  });
});
