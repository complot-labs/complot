/**
 * Shipping: from "a coding tool changed files in a thread" to "merged".
 * `registerShip()` mounts everything through the Code section's seam
 * (`features/code/workbench`); nothing here touches the thread screen.
 */
import './ship.css';
import { host } from '../../lib/host';
import { currentStrings } from '../../lib/i18n';
import { commandPalette } from '../../ui';
import { activeThread, isDesk, registerHeaderItem, registerPanelTab } from '../code/workbench';
import { currentPlace } from '../shell/place';
import { ChangesPanel } from './changes/ChangesPanel';
import { watchThreadNotes } from './changes/notes-store';
import { GitAction } from './GitAction';
import { PullRequestPanel } from './pr/PullRequestPanel';
import { hasPrimary, primaryLabel, runPrimary } from './primary';
import { onThreadPullRequests, threadPullRequest } from './store';
import { shipStrings } from './strings';

export { Archive, type ArchiveProps } from './Archive';
export { CommitDialog, type CommitDialogProps } from './CommitDialog';
export { ConnectDialog, type ConnectDialogProps } from './ConnectDialog';
export { ChangesPanel, type ChangesPanelProps } from './changes/ChangesPanel';
export {
  DefaultBranchDialog,
  type DefaultBranchDialogProps,
  NewBranchDialog,
  type NewBranchDialogProps,
} from './dialogs';
export { GitAction } from './GitAction';
export { PullRequestPanel, type PullRequestPanelProps } from './pr/PullRequestPanel';
export { shipSection } from './settings-section';
export { shipShortcuts } from './shortcuts';

/** How often, at most, the host hears that the person is writing in a thread. */
const TYPING_EVERY_MS = 2000;

let undo: (() => void) | null = null;

/**
 * Registers the git action in the thread header, the Changes and Pull request
 * tabs of the side panel, and the palette command. Safe to call more than
 * once; returns the function that takes it all back.
 */
export function registerShip(): () => void {
  if (undo !== null) return undo;
  const offs: (() => void)[] = [];

  offs.push(registerHeaderItem({ id: 'ship.git', order: 100, Component: GitAction }));
  // A deleted thread's notes go with it.
  offs.push(watchThreadNotes());

  offs.push(
    registerPanelTab({
      id: 'changes',
      title: () => currentStrings(shipStrings).changes,
      icon: 'file-diff',
      order: 10,
      // Also while the folder is being made, or rests: a tab that came with the folder would push
      // the one in front away.
      when: (context) => context.repository,
      Component: ChangesPanel,
    }),
  );

  // The pull request tab exists only for a thread that has one. Whether it does is learned
  // after the fact, so the kind is registered again whenever that changes and the panel
  // looks at `when` once more.
  const pullRequestTab = (): (() => void) =>
    registerPanelTab({
      id: 'pull-request',
      title: () => currentStrings(shipStrings).pullRequest,
      icon: 'git-pull-request',
      order: 20,
      when: (context) => !isDesk(context) && threadPullRequest(context.threadId).link !== null,
      Component: PullRequestPanel,
    });
  let offTab = pullRequestTab();
  offs.push(() => offTab());
  offs.push(
    onThreadPullRequests(() => {
      offTab = pullRequestTab();
    }),
  );

  offs.push(
    commandPalette.register({
      id: 'ship.run',
      title: (language) => primaryLabel() ?? shipStrings[language].shipCommand,
      group: (language) => shipStrings[language].groupGit,
      icon: 'git-commit',
      shortcut: 'ship.run',
      keywords: ['git', 'commit', 'push', 'pull request', 'merge', 'ship'],
      run: runPrimary,
      // Behind the terminals the thread's header is not on screen: nothing presses it from there.
      when: () => currentPlace() === 'code' && hasPrimary(),
    }),
  );

  // An automatic message waits while the person is writing in that thread: the host is told,
  // at most once every couple of seconds, that they are.
  let told = 0;
  const onInput = (event: Event): void => {
    const thread = activeThread.get();
    if (thread === null || isDesk(thread)) return;
    const target = event.target;
    if (
      !(target instanceof HTMLTextAreaElement) &&
      !(target instanceof HTMLElement && target.isContentEditable)
    ) {
      return;
    }
    const now = Date.now();
    if (now - told < TYPING_EVERY_MS) return;
    told = now;
    void host.call('ship.typing', { threadId: thread.threadId }).catch(() => undefined);
  };
  window.addEventListener('input', onInput, { capture: true, passive: true });
  offs.push(() => window.removeEventListener('input', onInput, { capture: true }));

  undo = () => {
    undo = null;
    for (const off of offs.splice(0).reverse()) off();
  };
  return undo;
}
