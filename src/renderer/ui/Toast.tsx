import { useEffect, useSyncExternalStore } from 'react';
import { useStrings } from '../lib/i18n';
import { Button } from './Button';
import { Icon } from './Icon';
import { IconButton } from './IconButton';
import { uiStrings } from './strings';
import { createToastQueue, type ToastInput } from './toast-store';

const queue = createToastQueue();

/**
 * Says that something happened, in one line, bottom right of the content card:
 * `toast('Branch created')`, `toast({ text, tone: 'error', action })`.
 * Not for confirming a copy (the glyph does that) and not for explanations.
 */
export function toast(input: string | ToastInput): string {
  return queue.push(typeof input === 'string' ? { text: input } : input);
}

export function dismissToast(id: string): void {
  queue.dismiss(id);
}

/** Mounted once by `UiProvider`. Clocks stop under the pointer, with focus inside, and while the window is in the background. */
export function ToastViewport() {
  const s = useStrings(uiStrings);
  const items = useSyncExternalStore(queue.subscribe, queue.get);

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
          {/* An error stays until closed. A toast with an action word has that one button and leaves by itself. */}
          {(item.tone === 'error' || item.action === undefined) && (
            <IconButton
              label={s.close}
              icon="x"
              size={24}
              tooltipSide="top"
              className="ui-toast-close"
              onClick={() => queue.dismiss(item.id)}
            />
          )}
        </div>
      ))}
    </section>
  );
}
