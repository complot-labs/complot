/**
 * Tells the host what the person is looking at, so a notification is never
 * raised about it: the window's focus and visibility, the Code thread, the
 * terminals or the agent on screen (only in the section and view that is shown), when the person last
 * typed, and when they last pressed a key or the pointer anywhere (once a
 * minute at most: the chief speaks first when they come back). Sent only when
 * something changed; nothing is polled.
 */
import type { Presence } from '../../../shared/notify';
import { host } from '../../lib/host';
import { onWindowVisibility } from '../../lib/visibility';
import { activeThread } from '../code/workbench';
import { currentPlace, onPlace } from '../shell/place';
import { visibleAgent, visibleRoom, visibleTerminals } from './seams';

/** A keystroke reports the time again only after this long. */
const TYPING_REPORT_MS = 2000;
/** Any key or press reports the person active again only after this long. */
const ACTIVE_REPORT_MS = 60_000;

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'TEXTAREA' || (tag === 'INPUT' && (target as HTMLInputElement).type === 'text');
}

let started = false;

export function startPresence(): () => void {
  if (started) return () => undefined;
  started = true;
  let visible = document.documentElement.dataset.window !== 'hidden';
  let typedAt: number | null = null;
  let activeAt: number | null = null;
  let last = '';
  let queued = false;

  const now = (): Presence => {
    const place = currentPlace();
    return {
      focused: document.hasFocus(),
      visible,
      threadId: place === 'code' ? (activeThread.get()?.threadId ?? null) : null,
      agentId: place === 'agents' ? visibleAgent.get() : null,
      roomId: place === 'agents' ? visibleRoom.get() : null,
      deskIds: place === 'terminals' ? visibleTerminals.get() : [],
      typedAt,
      activeAt,
    };
  };

  const send = (force = false): void => {
    const presence = now();
    const signature = JSON.stringify(presence);
    if (!force && signature === last) return;
    last = signature;
    host.call('notify.report', presence).catch(() => {
      // Sent again on the next change, or when the host is back.
      last = '';
    });
  };
  const soon = (): void => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      send();
    });
  };

  const onActive = (): void => {
    const at = Date.now();
    if (activeAt !== null && at - activeAt < ACTIVE_REPORT_MS) return;
    activeAt = at;
    soon();
  };
  const onFocus = (): void => {
    activeAt = Date.now();
    soon();
  };

  const onKey = (event: KeyboardEvent): void => {
    onActive();
    if (!isEditable(event.target)) return;
    const at = Date.now();
    if (typedAt !== null && at - typedAt < TYPING_REPORT_MS) return;
    typedAt = at;
    soon();
  };

  window.addEventListener('focus', onFocus);
  window.addEventListener('blur', soon);
  document.addEventListener('keydown', onKey, { capture: true, passive: true });
  document.addEventListener('pointerdown', onActive, { capture: true, passive: true });
  const offs = [
    onWindowVisibility((next) => {
      visible = next === 'visible';
      soon();
    }),
    activeThread.subscribe(soon),
    visibleAgent.subscribe(soon),
    visibleRoom.subscribe(soon),
    visibleTerminals.subscribe(soon),
    onPlace(soon),
    // A host that restarted knows nothing yet.
    host.onStatus((status) => {
      if (status === 'connected') send(true);
    }),
  ];
  soon();
  return () => {
    started = false;
    window.removeEventListener('focus', onFocus);
    window.removeEventListener('blur', soon);
    document.removeEventListener('keydown', onKey, { capture: true });
    document.removeEventListener('pointerdown', onActive, { capture: true });
    for (const off of offs) off();
  };
}
