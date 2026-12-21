import { Tooltip as Base } from '@base-ui/react/tooltip';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { useStrings } from '../../../lib/i18n';
import { useStore } from '../../../lib/store';
import { MOTION } from '../../../styles/motion';
import { Icon } from '../../../ui/Icon';
import { MiddleTruncate } from '../../../ui/Row';
import { Counts } from '../../ship/Counts';
import { titleOf } from '../derive';
import { codeData } from '../state';
import { codeStrings } from '../strings';

interface At {
  readonly threadId: string;
  readonly row: HTMLElement;
}

/**
 * What a thread's row has no room for, beside it once the pointer rests there: its whole title,
 * and under it the branch it works on and how much it changed. One for the whole list, moved from
 * row to row: a tooltip per row would be hundreds of them for one that shows.
 */
export function RowTip({ list }: { readonly list: RefObject<HTMLElement | null> }) {
  const [at, setAt] = useState<At | null>(null);
  // Its words stay while it fades.
  const last = useRef<At | null>(null);
  if (at !== null) last.current = at;

  useEffect(() => {
    const root = list.current;
    if (root === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let over: HTMLElement | null = null;
    let left = Number.NEGATIVE_INFINITY;
    const leave = (): void => {
      clearTimeout(timer);
      over = null;
      setAt((now) => {
        if (now !== null) left = performance.now();
        return null;
      });
    };
    const enter = (event: PointerEvent): void => {
      const target = event.target instanceof Element ? event.target : null;
      // The row's own actions say themselves; a pressed pointer is dragging something.
      const row =
        event.pointerType !== 'mouse' || event.buttons !== 0
          ? null
          : (target?.closest('.ui-row-reveal') ?? null) !== null
            ? null
            : (target?.closest<HTMLElement>('[data-thread]') ?? null);
      if (row === over) return;
      leave();
      const threadId = row?.dataset.thread;
      if (row === null || threadId === undefined) return;
      over = row;
      const wait = performance.now() - left < MOTION.tipGroupWindow ? 0 : MOTION.tipDelay;
      timer = setTimeout(() => setAt({ threadId, row }), wait);
    };
    root.addEventListener('pointerover', enter);
    root.addEventListener('pointerleave', leave);
    root.addEventListener('pointerdown', leave);
    root.addEventListener('contextmenu', leave);
    root.addEventListener('scroll', leave, { capture: true, passive: true });
    window.addEventListener('keydown', leave);
    window.addEventListener('blur', leave);
    return () => {
      clearTimeout(timer);
      root.removeEventListener('pointerover', enter);
      root.removeEventListener('pointerleave', leave);
      root.removeEventListener('pointerdown', leave);
      root.removeEventListener('contextmenu', leave);
      root.removeEventListener('scroll', leave, { capture: true });
      window.removeEventListener('keydown', leave);
      window.removeEventListener('blur', leave);
    };
  }, [list]);

  const shown = at ?? last.current;
  if (shown === null) return null;
  return (
    <Base.Root open={at !== null}>
      <Base.Portal>
        <Base.Positioner
          className="ui-positioner"
          data-layer="tip"
          anchor={shown.row}
          side="right"
          align="start"
          sideOffset={12}
          collisionPadding={12}
        >
          <Base.Popup className="ui-tip ui-glass code-tip" data-weight="thick">
            <Words threadId={shown.threadId} />
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}

function Words({ threadId }: { readonly threadId: string }) {
  const s = useStrings(codeStrings);
  const data = useStore(codeData);
  const thread = data.threads.get(threadId);
  if (thread === undefined) return null;
  const workspace = data.workspaces.get(threadId);
  const branch = workspace?.branch ?? null;
  const changes = workspace?.changes ?? null;
  return (
    <>
      <span className="code-tip-title">{titleOf(thread, workspace, s.newThread)}</span>
      {(branch !== null || changes !== null) && (
        <span className="code-tip-facts">
          {branch !== null && (
            <span className="code-tip-branch">
              <Icon name="git-branch" size={12} />
              <MiddleTruncate text={branch} />
            </span>
          )}
          {changes !== null && <Counts added={changes.added} removed={changes.removed} />}
        </span>
      )}
    </>
  );
}
