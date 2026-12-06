import { useEffect, useSyncExternalStore } from 'react';
import { useStrings } from '../lib/i18n';
import { Button } from './Button';
import { Icon } from './Icon';
import { IconButton } from './IconButton';
import { isModalOpen, onModalChange } from './modal-state';
import { uiStrings } from './strings';
import { createToastQueue, type ToastInput } from './toast-store';

const queue = createToastQueue();

/**
 * Says that something happened, in one line: `toast('Branch created')`,
 * `toast({ text, tone: 'error', action })`. Not for confirming a copy (the glyph does that)
 * and not for explanations.
 *
 * Where it stands: in the middle of the title bar, the one place of the window with nothing
 * to press; a second and a third stand under it. How it leaves: by itself, every one (a
 * failure after a longer while), and at once through its close glyph, which every toast has.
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
 * Mounted once by `UiProvider`. Clocks stop under the pointer, with focus inside, and while the
 * window is in the background; the whole queue holds while a dialog is open.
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

  return (
    <section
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
              onClick={() => {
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
            onClick={() => queue.dismiss(item.id)}
          />
        </div>
      ))}
    </section>
  );
}
