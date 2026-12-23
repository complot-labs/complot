/**
 * What someone is about to allow, never cut in silence: where it is longer than its well, it says
 * how many lines more there are and opens by a press, whole. Whoever draws it holds the yes back
 * until then.
 */
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { useStrings } from '../../renderer/lib/i18n';
import { pocketStrings } from '../strings';

interface WholeProps {
  readonly className: string;
  /** Whether part of it is out of sight. */
  readonly onFolded: (folded: boolean) => void;
  readonly children: ReactNode;
}

export function Whole({ className, onFolded, children }: WholeProps) {
  const s = useStrings(pocketStrings);
  const well = useRef<HTMLDivElement>(null);
  const inside = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(0);
  useLayoutEffect(() => {
    const box = well.current;
    const all = inside.current;
    if (box === null || all === null || open) {
      setMore(0);
      onFolded(false);
      return;
    }
    const measure = (): void => {
      const hidden = box.scrollHeight - box.clientHeight;
      const line = Number.parseFloat(getComputedStyle(all).lineHeight) || 20;
      const lines = hidden > 1 ? Math.max(1, Math.round(hidden / line)) : 0;
      setMore(lines);
      onFolded(lines > 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(all);
    return () => observer.disconnect();
  }, [open, onFolded]);
  return (
    <div className="pk-whole" data-open={open ? '' : undefined}>
      <div ref={well} className={className}>
        <div ref={inside}>{children}</div>
      </div>
      {more > 0 && (
        <button type="button" className="pk-unfold" onClick={() => setOpen(true)}>
          {s.moreLines(more)}
        </button>
      )}
    </div>
  );
}
