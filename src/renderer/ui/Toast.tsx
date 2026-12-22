import { type MouseEvent, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { useStrings } from '../lib/i18n';
import { Button } from './Button';
import { Icon } from './Icon';
import { IconButton } from './IconButton';
import { isModalOpen, onModalChange } from './modal-state';
import { uiStrings } from './strings';
import { toastLayer } from './toast-slot';
import { createToastQueue, type ToastInput } from './toast-store';

const queue = createToastQueue();

/**
 * Says that something happened, in one line: `toast('Branch created')`,
 * `toast({ text, tone: 'error', action })`. Not for confirming a copy (the glyph does that)
 * and not for explanations.
 *
 * Where it stands: alone, in the free middle of the title bar, the one place of the window
 * with nothing to press. There is one toast at a time and nothing is drawn under the bar: the
 * others wait their turn, and the one on screen leaves sooner while they do. How it leaves:
 * by itself, every one (a failure after a longer while), and at once through its close glyph,
 * which every toast has; closing it or pressing its action brings the next.
 *
 * A toast never draws over a dialog: it stands under the scrim, and one raised while a dialog
 * is open waits until it closes. So what a dialog's own controls have to say is said inside
 * the dialog, next to them, never with a toast.
 */
export function toast(input: string | ToastInput): string {
  return queue.push(typeof input === 'string' ? { text: input } : input);
}

export function dismissToast(id: string): void {
  queue.dismiss(id);
}

/**
 * Renames what a toast is about while it is on screen or waits its turn, so it names its
 * subject as it is named when it is seen. Its clock and its place stay. False once it is gone.
 */
export function renameToast(id: string, about: string): boolean {
  return queue.rename(id, about);
}

/**
 * Mounted once by `UiProvider`. The clock stops under the pointer, with focus inside, and while
 * the window is in the background; the whole line holds while a dialog is open.
 */
export function ToastViewport() {
  const s = useStrings(uiStrings);
  const items = useSyncExternalStore(queue.subscribe, queue.get);

  useEffect(() => {
    const sync = ({ open }: { readonly open: boolean }): void =>
      open ? queue.hold('modal') : queue.release('modal');
    sync({ open: isModalOpen() });
    const off = onModalChange(sync);
    return () => {
      off();
      queue.release('modal');
    };
  }, []);

  useEffect(() => {
    const onBlur = (): void => queue.pause('blur');
    const onFocus = (): void => queue.resume('blur');
    if (!document.hasFocus()) onBlur();
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      onFocus();
    };
  }, []);

  // The pointer over a toast and focus inside it hold that toast's clock, not the next one's.
  // A toast that is closed is removed with the pointer or the focus still on it, and nothing
  // says they left; so with every new toast (and with none) both are let go. The pointer that
  // closed the last one and rests where the next is drawn holds that one too, until it moves
  // off: nothing says it arrived either.
  const layer = useRef<HTMLElement>(null);
  const pressedAt = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const pressed = (event: MouseEvent): void => {
    // A press from the keyboard has no place.
    pressedAt.current = event.detail > 0 ? { x: event.clientX, y: event.clientY } : null;
  };
  // Where it stands is the title bar's to say (`toast-slot.ts`).
  useLayoutEffect(() => (layer.current === null ? undefined : toastLayer(layer.current)), []);
  const shown = items[0]?.id;
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs for each toast that takes the place
  useLayoutEffect(() => {
    queue.resume('hover');
    queue.resume('focus');
    const point = pressedAt.current;
    pressedAt.current = null;
    const band = layer.current?.getBoundingClientRect();
    const box = layer.current?.querySelector('.ui-toast')?.getBoundingClientRect();
    if (point === null || band === undefined || box === undefined) return;
    // Across, the toast itself; down, the whole bar: the toast is still sliding in.
    const under =
      point.x >= box.left && point.x <= box.right && point.y >= band.top && point.y <= band.bottom;
    if (!under) return;
    queue.pause('hover');
    const moved = (event: PointerEvent): void => {
      window.removeEventListener('pointermove', moved);
      const inside = event.target instanceof Node && layer.current?.contains(event.target);
      if (inside !== true) queue.resume('hover');
    };
    window.addEventListener('pointermove', moved);
    return () => window.removeEventListener('pointermove', moved);
  }, [shown]);

  return (
    <section
      ref={layer}
      className="ui-toasts"
      aria-label={s.notifications}
      onPointerEnter={() => queue.pause('hover')}
      onPointerLeave={() => queue.resume('hover')}
      onFocus={() => queue.pause('focus')}
      onBlur={() => queue.resume('focus')}
    >
      {items.map((item) => (
        <div
          key={item.id}
          className="ui-toast ui-glass"
          data-weight="thick"
          role={item.tone === 'error' ? 'alert' : 'status'}
          data-tone={item.tone}
          data-close={item.tone === 'error' || item.action !== undefined ? 'slot' : 'over'}
          data-leaving={item.leaving ? '' : undefined}
        >
          {item.tone === 'error' && <Icon name="circle-alert" />}
          {item.tone === 'ok' && <Icon name="check" />}
          {/* A plain line has no glyph, except where there is room for nothing else. */}
          {item.tone === 'neutral' && <Icon name="bell" className="ui-toast-mark" />}
          {item.about === undefined ? (
            <span className="ui-toast-text">{item.text}</span>
          ) : (
            <span className="ui-toast-text" data-parts="">
              <span className="ui-toast-about">{item.about}</span>
              <span>{item.text}</span>
            </span>
          )}
          {item.action !== undefined && (
            <Button
              size={24}
              onClick={(event) => {
                pressed(event);
                item.action?.run();
                queue.dismiss(item.id);
              }}
            >
              {item.action.label}
            </Button>
          )}
          {/* Every toast can be closed: the glyph shows under the pointer, and always on a failure. */}
          <IconButton
            label={s.close}
            icon="x"
            size={24}
            tooltipSide="bottom"
            className="ui-toast-close"
            onClick={(event) => {
              pressed(event);
              queue.dismiss(item.id);
            }}
          />
        </div>
      ))}
    </section>
  );
}
