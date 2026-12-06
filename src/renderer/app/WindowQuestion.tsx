import { useEffect, useState } from 'react';
import type { WindowQuestion as Question } from '../../shared/bridge';
import { bridge } from '../lib/bridge';
import { ConfirmDialog } from '../ui/ConfirmDialog';

/**
 * A question main asks before it stops work (quitting or restarting for an update while
 * something runs), drawn as the app's own dialog: the system's box follows neither the theme
 * nor the design. Main is told at once that the question is on screen, then the answer; a
 * question main takes back closes without one.
 */
export function WindowQuestion() {
  const [current, setCurrent] = useState<{ question: Question; open: boolean } | null>(null);

  useEffect(
    () =>
      bridge.window.onAsk((ask) => {
        if ('withdrawn' in ask) {
          setCurrent((shown) =>
            shown !== null && shown.question.id === ask.id ? { ...shown, open: false } : shown,
          );
          return;
        }
        bridge.window.answer(ask.id, 'shown');
        setCurrent({ question: ask, open: true });
      }),
    [],
  );

  if (current === null) return null;
  const { question, open } = current;
  return (
    <ConfirmDialog
      open={open}
      title={question.title}
      body={question.body}
      confirmLabel={question.confirm}
      cancelLabel={question.cancel}
      danger
      onResolve={(confirmed) => {
        if (!open) return;
        bridge.window.answer(question.id, confirmed ? 'yes' : 'no');
        // The words stay while the panel fades out.
        setCurrent({ question, open: false });
      }}
    />
  );
}
