import { openThread } from '../actions';
import { activeThreadId } from '../state';
import { activeThread, panel } from '../workbench';

/** Opens a thread and asks its side panel for something once the thread is the one on screen. */
export function openWith(threadId: string, request: Parameters<typeof panel.open>[0]): void {
  openThread(threadId);
  let tries = 0;
  const ask = (): void => {
    if (activeThreadId() !== threadId) return;
    if (activeThread.get()?.threadId === threadId && panel.open(request)) return;
    // The screen, its panel and its tabs come one after another.
    if (++tries < 60) setTimeout(ask, 50);
  };
  ask();
}
