import { host } from '../../lib/host';
import { getSetting } from '../../lib/settings';
import { MOTION } from '../../styles/motion';
import { useWhileVisible } from '../shell';
import { useFirstPictureShown, useHoldFirstPicture } from '../shell/first-picture';
import './code.css';
import './commands';
import './snapshots';
import { BoardScreen } from './board/BoardScreen';
import { CompareScreen } from './compare/CompareScreen';
import { EarlierSessions } from './EarlierSessions';
import { useThreadItems } from './items';
import { IssuesDialog } from './list/IssuesDialog';
import { threadsOnScreen } from './rows-on-screen';
import { activeThreadId, useCodeData, useView } from './state';
import { ThreadScreen } from './ThreadScreen';
import { TurnChangesDialog } from './TurnChangesDialog';

/**
 * On the way in, the window waits for the projects and threads and for the conversation of
 * the thread that was open. That conversation is read alongside the lists, not after them:
 * the thread named last time is asked for at once, and dropped if it is gone.
 */
function CodeFirstPicture() {
  const data = useCodeData();
  const view = useView();
  const open = view.kind === 'thread' ? view.threadId : null;
  const threadId = data.ready ? open : getSetting('code.lastThread') || null;
  const items = useThreadItems(threadId);
  useHoldFirstPicture(!data.ready || (threadId !== null && !items.loaded));
  return null;
}

/** The Chat view of Code: the thread on screen, or the thread that has not started. */
export function CodeMain() {
  const view = useView();
  const pictured = useFirstPictureShown();

  // Coming back to the window: what may have changed meanwhile is read again, for the rows on
  // screen. Nothing of it belongs to the first picture: the window shows first. Nor to a change
  // of section: which rows show is read from their places, once the two sections have crossed.
  useWhileVisible('code', () => {
    if (!pictured) return;
    const refresh = (): void => {
      host.call('sessions.windowFocused').catch(() => undefined);
      const threadIds = threadsOnScreen(activeThreadId());
      if (threadIds.length === 0) return;
      host.call('code.refreshChanges', { threadIds }).catch(() => undefined);
    };
    const settled = setTimeout(refresh, MOTION.swap);
    window.addEventListener('focus', refresh);
    return () => {
      clearTimeout(settled);
      window.removeEventListener('focus', refresh);
    };
  }, [pictured]);

  return (
    <>
      {!pictured && <CodeFirstPicture />}
      {view.kind === 'group' ? (
        <CompareScreen groupId={view.groupId} />
      ) : view.kind === 'board' ? (
        <BoardScreen />
      ) : (
        <ThreadScreen />
      )}
      <TurnChangesDialog />
      <EarlierSessions />
      <IssuesDialog />
    </>
  );
}
