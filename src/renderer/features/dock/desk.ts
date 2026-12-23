import { useCallback } from 'react';
import { type DeskServes, deskPanelId } from '../../../shared/desk';
import type { Project } from '../../../shared/projects';
import { getSetting } from '../../lib/settings';
import { createStore, useStore } from '../../lib/store';
import {
  applyChange,
  bringForward,
  showTarget,
  showWay,
  typingInPanel,
} from '../code/preview/show';
import { codeData } from '../code/state';
import { activeThread, isDesk, type ThreadContext } from '../code/workbench';
import { currentLayout, moveTabToPanel, openTab } from './actions';
import { detect, isClosedIn, openIn } from './device/projects';
import { readTabLeaf } from './door';
import { loadLayout } from './store';

/**
 * What the Terminals view asks of a project's side panel: the panel itself is the one a thread
 * has, under a context without a thread; its tabs may stand among the terminals (`door.ts`).
 */

const contexts = new Map<string, ThreadContext>();

/** The context of a project's own panel: the same object while nothing in it changed. */
export function projectContext(project: Pick<Project, 'id' | 'path' | 'git'>): ThreadContext {
  const known = contexts.get(project.id);
  const { isRepository } = project.git;
  if (known?.cwd === project.path && known.repository === isRepository) return known;
  const next: ThreadContext = {
    threadId: deskPanelId(project.id),
    cwd: project.path,
    projectId: project.id,
    repository: isRepository,
  };
  contexts.set(project.id, next);
  return next;
}

/** The panel of each project as it was on screen last: its folder is that of the terminal with the keys. */
const lastOnScreen = createStore<ReadonlyMap<string, ThreadContext>>(new Map());
activeThread.subscribe(() => {
  const context = activeThread.get();
  if (context === null || !isDesk(context) || context.projectId === null) return;
  const { projectId } = context;
  lastOnScreen.set((map) =>
    map.get(projectId) === context ? map : new Map(map).set(projectId, context),
  );
});

/**
 * What a tab of a project that stands among the terminals is about: the same as its panel, so a
 * terminal's own copy when that one has the keys, or had them last.
 */
export function useStandingContexts(): (project: Project) => ThreadContext {
  const last = useStore(lastOnScreen);
  return useCallback((project) => last.get(project.id) ?? projectContext(project), [last]);
}

/**
 * A leaf of the screen of terminals was let go over something else: a tab goes back to the panel
 * when that is the panel. False: nothing here takes it.
 */
export function leaveToPanel(leaf: string, over: Element): boolean {
  const parts = readTabLeaf(leaf);
  if (parts === null || over.closest('[data-dock-panel]') === null) return false;
  const project = codeData.get().projects.find((item) => item.id === parts.projectId);
  if (project === undefined) return false;
  moveTabToPanel(projectContext(project), parts.tabId);
  return true;
}

/**
 * Shows what a terminal of a project serves: its phones, or its page. `asked`: the person pressed
 * for it. By itself (it has just begun to answer) it follows the setting, comes no more once the
 * person closed it there, and never takes the keyboard or the place of what is being typed in.
 */
export async function showServed(
  context: ThreadContext,
  serves: DeskServes,
  asked: boolean,
): Promise<void> {
  const { threadId, cwd } = context;
  if (cwd === null) return;
  if (serves.kind === 'web' || (await detect(cwd)) === null) {
    const target = { kind: 'server', url: serves.url, root: cwd, refreshes: true } as const;
    if (asked) await showTarget(threadId, target);
    else {
      const said = { threadId, turnId: null, phase: 'end', reload: false, news: true } as const;
      await applyChange({ ...said, target });
    }
    return;
  }
  await loadLayout(threadId);
  const onScreen = activeThread.get()?.threadId === threadId;
  const way = asked
    ? 'front'
    : showWay({
        phase: 'end',
        news: true,
        auto: getSetting('dock.autoPreview'),
        closed: await isClosedIn(context),
        typing: onScreen && typingInPanel(document, false),
      });
  if (way !== 'front') return;
  if (asked) openIn(context);
  const tab =
    currentLayout(context)?.tabs.find((item) => item.kind === 'device') ??
    openTab(context, 'device', {}, { intent: null });
  if (tab !== null) bringForward(threadId, tab, !asked);
}
