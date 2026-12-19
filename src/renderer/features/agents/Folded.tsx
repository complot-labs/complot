/**
 * What one agent sent another, whole and formatted as it was written: a long one folds to a few
 * lines with "Show all", which opens it in place (and "Show less" folds it again).
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { useStrings } from '../../lib/i18n';
import { Prose } from '../thread';
import { readingStrings } from './reading/strings';

export function Folded({ text }: { readonly text: string }) {
  const r = useStrings(readingStrings);
  const box = useRef<HTMLDivElement>(null);
  const [whole, setWhole] = useState(false);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const element = box.current;
    if (element === null || whole) return;
    const measure = (): void => setCut(element.scrollHeight > element.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [whole]);
  return (
    <div className="ab-folded" data-whole={whole ? '' : undefined} data-cut={cut ? '' : undefined}>
      <div ref={box} className="ab-folded-text">
        <Prose text={text} />
      </div>
      {(cut || whole) && (
        <button
          type="button"
          className="ab-said-more"
          data-action={whole ? 'show-less' : 'show-all'}
          onClick={() => setWhole(!whole)}
        >
          {whole ? r.showLess : r.showAll}
        </button>
      )}
    </div>
  );
}
