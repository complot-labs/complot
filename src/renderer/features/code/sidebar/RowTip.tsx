import { Tooltip as Base } from '@base-ui/react/tooltip';
import { type RefObject, useEffect, useRef, useState } from 'react';
import type { ThreadWorkspace } from '../../../../shared/code';
import { type Thread, waitsForPerson } from '../../../../shared/sessions';
import { useStrings } from '../../../lib/i18n';
import { useStore } from '../../../lib/store';
import { MOTION } from '../../../styles/motion';
import { Icon } from '../../../ui/Icon';
import { RelativeTime } from '../../../ui/RelativeTime';
import { MiddleTruncate } from '../../../ui/Row';
import { Counts } from '../../ship/Counts';
import { activityOf, attentionOf, titleOf } from '../derive';
import { type PullTone, pullLook } from '../pull-news';
import { codeData, type PullRequestGlyph } from '../state';
import { codeStrings } from '../strings';

interface At {
  readonly threadId: string;
  readonly row: HTMLElement;
}

/**
 * What a thread's row has no room for, beside it once the pointer rests there: its whole title, how
 * it stands and since when, and under it the branch it works on and how much it changed. One for the whole list, moved from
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
            <Tip threadId={shown.threadId} />
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}

type Words = (typeof codeStrings)['en'];

/** What the row says with its glyph and its one word, in full. */
function stateWords(
  thread: Thread,
  workspace: ThreadWorkspace | undefined,
  pullRequest: PullRequestGlyph | undefined,
  s: Words,
): { readonly words: string; readonly tone?: PullTone } | null {
  if (thread.archivedAt !== null) return { words: s.archived };
  const attention = attentionOf(thread, workspace);
  if (attention === 'working') return { words: s.working };
  if (attention === 'needs') {
    return waitsForPerson(thread)
      ? { words: s.needsYou, tone: 'warn' }
      : { words: s.failed, tone: 'bad' };
  }
  if (pullRequest === undefined) return thread.unread ? { words: s.unread } : null;
  if (pullRequest === 'open') return { words: s.pullOpen };
  if (pullRequest === 'draft') return { words: s.pullDraft };
  if (pullRequest === 'closed') return { words: s.pullClosed };
  const { word, tone } = pullLook(pullRequest);
  if (word === undefined) return null;
  return { words: s[word], ...(tone === undefined ? {} : { tone }) };
}

function Tip({ threadId }: { readonly threadId: string }) {
  const s = useStrings(codeStrings);
  const data = useStore(codeData);
  const thread = data.threads.get(threadId);
  if (thread === undefined) return null;
  const workspace = data.workspaces.get(threadId);
  const branch = workspace?.branch ?? null;
  const changes = workspace?.changes ?? null;
  const state = stateWords(thread, workspace, data.pullRequests.get(threadId), s);
  return (
    <>
      <span className="code-tip-title">{titleOf(thread, workspace, s.newThread)}</span>
      <span className="code-tip-facts">
        {state !== null && (
          <span className="code-mark" data-tone={state.tone}>
            {state.words}
          </span>
        )}
        <RelativeTime date={activityOf(thread, workspace)} />
      </span>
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
