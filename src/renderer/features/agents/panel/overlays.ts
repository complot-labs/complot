import { useEffect } from 'react';
import { coverBrowserViews } from '../../browser/views';

/** What sits in the page's body when nothing floats: the app itself. */
const resting = new Set<Element>(document.body.children);

function floating(): boolean {
  for (const child of document.body.children) {
    if (resting.has(child) || child.tagName === 'SCRIPT' || child.tagName === 'STYLE') continue;
    return true;
  }
  return document.querySelector('.ui-toast') !== null;
}

/**
 * While `active`: a real page is drawn over the app (the person holds an
 * agent's page), so anything of the app's own that floats — a menu, a dialog,
 * a tooltip, a toast — asks the page to step back to a still image while it
 * is there.
 */
export function useCoverUnderOverlays(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    let release: (() => void) | null = null;
    const check = (): void => {
      const present = floating();
      if (present && release === null) release = coverBrowserViews();
      else if (!present && release !== null) {
        release();
        release = null;
      }
    };
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true });
    const toasts = document.querySelector('.ui-toasts');
    if (toasts !== null) observer.observe(toasts, { childList: true });
    check();
    return () => {
      observer.disconnect();
      release?.();
    };
  }, [active]);
}
