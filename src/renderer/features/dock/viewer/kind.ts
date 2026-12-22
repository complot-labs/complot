import type { DockTab } from '../../../../shared/dock';
import { currentStrings, useStrings } from '../../../lib/i18n';
import { lazyPart } from '../../../lib/parts';
import { confirm } from '../../../ui/ConfirmDialog';
import type { PanelRequest, PanelTabKind, ThreadContext } from '../../code/workbench';
import { currentLayout } from '../actions';
import type { DockKindExtra, Route, TabLook } from '../kinds';
import { dockStrings } from '../strings';
import { documents, useDirty } from './documents';
import { absolutePath, baseName, iconFor, relativePath, samePath } from './paths';
import { viewerStrings } from './strings';

/**
 * A file: one tab per opened file. What a tab keeps is small and plain
 * (`{ path, line?, column?, preview? }`); the text and any unsaved edits live
 * in the documents store, so they survive the tab being out of sight.
 */

/** The file a tab shows, or null for a tab that was opened without one. */
export function pathOf(tab: DockTab): string | null {
  const path = tab.state.path;
  return typeof path === 'string' && path !== '' ? path : null;
}

function positive(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 ? value : undefined;
}

/**
 * Which tab answers a request for a file:
 * - the tab that already shows it (a request that is not a preview makes that tab stay);
 * - for a preview (a press in the tree, the agent being followed), the preview
 *   tab there is, unless it holds unsaved edits;
 * - otherwise a new tab.
 */
export function routeFile(
  request: PanelRequest,
  tabs: readonly DockTab[],
  context: ThreadContext,
  isDirty: (path: string) => boolean = documents.isDirty,
): Route | null {
  const path = typeof request.path === 'string' ? absolutePath(context.cwd, request.path) : null;
  if (path === null) return null;
  const line = positive(request.line);
  const column = positive(request.column);
  const preview = request.preview === true;
  // Only what the request names: a file asked for again without a line stays where it was.
  const position = {
    ...(line === undefined ? {} : { line }),
    ...(column === undefined ? {} : { column }),
  };

  const showing = tabs.find((tab) => {
    const shown = pathOf(tab);
    return shown !== null && samePath(shown, path);
  });
  if (showing !== undefined) {
    return {
      tabId: showing.id,
      remember: preview ? position : { ...position, preview: undefined },
    };
  }
  if (preview) {
    const reusable = tabs.find((tab) => {
      const shown = pathOf(tab);
      return tab.state.preview === true && (shown === null || !isDirty(shown));
    });
    if (reusable !== undefined) {
      // Another file takes the tab: its place in the old one means nothing here.
      return { tabId: reusable.id, remember: { path, line, column, preview: true } };
    }
  }
  return { state: { path, ...position, ...(preview ? { preview: true } : {}) } };
}

function useFileLook(tab: DockTab, context: ThreadContext): TabLook {
  const s = useStrings(viewerStrings);
  const path = pathOf(tab);
  const dirty = useDirty(path);
  if (path === null) return { title: currentStrings(dockStrings).file, icon: 'file' };
  const shown = relativePath(context.cwd, path);
  return {
    title: baseName(path),
    named: true,
    icon: iconFor(path),
    mark: dirty ? 'dirty' : null,
    tip: dirty ? s.unsavedTip(shown) : shown,
  };
}

function shownElsewhere(tab: DockTab, context: ThreadContext, path: string): boolean {
  const tabs = currentLayout(context)?.tabs ?? [];
  return tabs.some((other) => {
    if (other.id === tab.id || other.kind !== 'file') return false;
    const shown = pathOf(other);
    return shown !== null && samePath(shown, path);
  });
}

/** Closing a file with unsaved edits asks first, and says what is lost. */
async function confirmClose(tab: DockTab, context: ThreadContext): Promise<boolean> {
  const path = pathOf(tab);
  if (path === null || !documents.isDirty(path)) return true;
  // Another tab still shows the file: closing this one loses nothing.
  if (shownElsewhere(tab, context, path)) return true;
  const s = currentStrings(viewerStrings);
  return confirm({
    title: s.discardTitle(baseName(path)),
    body: s.discardBody,
    confirmLabel: s.discard,
    danger: true,
  });
}

function forget(tab: DockTab, context: ThreadContext): void {
  const path = pathOf(tab);
  if (path !== null && !shownElsewhere(tab, context, path)) documents.drop(path);
}

export const fileKind: { seam: Omit<PanelTabKind, 'Component'>; extra: DockKindExtra } = {
  seam: {
    id: 'file',
    title: () => currentStrings(dockStrings).file,
    icon: 'file-text',
    order: 25,
  },
  extra: {
    multiple: true,
    home: false,
    addable: false,
    Component: lazyPart(() => import('./FileTab')),
    useLook: useFileLook,
    route: routeFile,
    beforeClose: confirmClose,
    afterClose: forget,
  },
};
