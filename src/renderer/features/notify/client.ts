/**
 * The window's part of notifications: the in-app line (a toast with "Open"),
 * the sound, and opening what a clicked notification or tray entry is about.
 * The host decides; this only shows.
 */
import type { NotifyTarget, Shown } from '../../../shared/notify';
import { targetKey } from '../../../shared/notify';
import { plainLine } from '../../../shared/plain';
import { host } from '../../lib/host';
import { currentStrings } from '../../lib/i18n';
import { renameToast, toast } from '../../ui/Toast';
import { openTarget } from './seams';
import { playSound, soundOf, soundProbe } from './sounds';
import { notifyStrings } from './strings';

/**
 * The in-app line, in plain words (a message arrives with its markup): what
 * happened, and the name of what it happened to as a part of its own, so the
 * toast can cut each without losing the other. With only one of the two, that
 * one is the line.
 */
export function lineOf(shown: Pick<Shown, 'title' | 'body'>): {
  readonly text: string;
  readonly about?: string;
} {
  const title = shown.title.trim();
  const body = plainLine(shown.body);
  if (title === '') return { text: body };
  if (body === '') return { text: title };
  return { text: body, about: title };
}

/** The one in-app line per target: a newer one about the same thing replaces it. */
export function toastIdOf(target: NotifyTarget | null): string {
  return `notify:${targetKey(target)}`;
}

let started = false;

export function startNotifyClient(): () => void {
  if (started) return () => undefined;
  started = true;
  const offs = [
    host.on('notify.shown', (shown) => {
      if (shown.delivery === 'inApp') {
        const target = shown.target;
        toast({
          id: toastIdOf(target),
          ...lineOf(shown),
          tone: shown.kind === 'failed' ? 'error' : 'neutral',
          ...(target === null
            ? {}
            : {
                action: {
                  label: currentStrings(notifyStrings).open,
                  run: () => openTarget(target),
                },
              }),
        });
      }
      const sound = soundOf(shown.kind);
      if (shown.sound && sound !== null) {
        void playSound(sound, shown.muted ? 0 : undefined).catch(() => undefined);
      }
    }),
    host.on('notify.open', (target) => openTarget(target)),
    // A line about a thread names it as it is named when it is seen: the name the thread is
    // given after a quick first turn arrives once its line is already up, or waiting its turn.
    // Only a line that is still there is renamed; nothing else is looked up.
    host.on('sessions.threadChanged', (thread) => {
      if (thread.title.trim() === '') return;
      renameToast(toastIdOf({ kind: 'thread', threadId: thread.id }), thread.title);
    }),
  ];
  if (import.meta.env.COMPLOT_DEV_PAGES) {
    (window as unknown as { __complotSounds?: typeof soundProbe }).__complotSounds = soundProbe;
  }
  return () => {
    started = false;
    for (const off of offs) off();
  };
}
