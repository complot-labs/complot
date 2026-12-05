/**
 * The window's part of notifications: the in-app line (a toast with "Open"),
 * the sound, and opening what a clicked notification or tray entry is about.
 * The host decides; this only shows.
 */
import type { Shown } from '../../../shared/notify';
import { targetKey } from '../../../shared/notify';
import { plainLine } from '../../../shared/plain';
import { host } from '../../lib/host';
import { currentStrings } from '../../lib/i18n';
import { toast } from '../../ui/Toast';
import { openTarget } from './seams';
import { playSound, soundOf, soundProbe } from './sounds';
import { notifyStrings } from './strings';

/** One line: what it is about, then what happened, in plain words (a message arrives with its markup). */
export function lineOf(shown: Pick<Shown, 'title' | 'body'>): string {
  const title = shown.title.trim();
  const body = plainLine(shown.body);
  if (title === '') return body;
  if (body === '') return title;
  return `${title} · ${body}`;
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
          // One line per target: a newer one replaces it.
          id: `notify:${targetKey(target)}`,
          text: lineOf(shown),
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
  ];
  if (import.meta.env.COMPLOT_DEV_PAGES) {
    (window as unknown as { __complotSounds?: typeof soundProbe }).__complotSounds = soundProbe;
  }
  return () => {
    started = false;
    for (const off of offs) off();
  };
}
