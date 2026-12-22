/**
 * Things the tool or the app says between turns: a limit was reached, the
 * conversation was compacted, the model changed, the process exited. One quiet
 * line each; color only when the person has to do something.
 */
import { Collapsible } from '@base-ui/react/collapsible';
import { memo, type PointerEvent, useLayoutEffect, useReducer, useRef } from 'react';
import { withoutFinalPeriod } from '../../../shared/wording';
import { useLanguage, useStrings } from '../../lib/i18n';
import { Button } from '../../ui/Button';
import { Icon, type IconName } from '../../ui/Icon';
import { Tooltip } from '../../ui/Tooltip';
import { type NoticeChoice, useThread } from './context';
import { formatReset } from './format';
import { mustAct, type NoticeItem } from './model';
import { useToggle } from './open-state';
import { PullNotices } from './PullNotices';
import { isPullNotice } from './pull-notices';
import { threadStrings } from './strings';

const GLYPH: Readonly<Record<NoticeItem['notice']['level'], IconName>> = {
  info: 'info',
  warn: 'triangle-alert',
  error: 'circle-alert',
};

/** Notices that mark a point in the conversation rather than say something about it. */
const MARKS = new Set(['compacted']);

type Slot =
  | { readonly id: string; readonly choice: NoticeChoice }
  | { readonly id: string; readonly choice: null; readonly width: number };

/**
 * The offers of a notice, each in its place. Taking one removes it ("Continue at" leaves once
 * it is scheduled), and the next would slide under the pointer that pressed it: a second press
 * would then do something the person did not choose. So while the pointer rests on the line an
 * offer that left keeps its place, empty, at its width; the row closes up when the pointer
 * leaves. A press from the keyboard holds nothing.
 */
function useHeldSlots(choices: readonly NoticeChoice[]) {
  const row = useRef<HTMLSpanElement>(null);
  const inside = useRef(false);
  // The row as it stood when the pointer came in: the order of its offers and their widths.
  const held = useRef<{ order: readonly string[]; widths: ReadonlyMap<string, number> }>({
    order: [],
    widths: new Map(),
  });
  const [, redraw] = useReducer((count: number) => count + 1, 0);

  let slots: readonly Slot[] = choices.map((choice) => ({ id: choice.id, choice }));
  if (inside.current) {
    const now = new Map(choices.map((choice) => [choice.id, choice]));
    const kept: Slot[] = held.current.order.map((id) => {
      const choice = now.get(id);
      return choice !== undefined
        ? { id, choice }
        : { id, choice: null, width: held.current.widths.get(id) ?? 0 };
    });
    const known = new Set(held.current.order);
    slots = [...kept, ...slots.filter((slot) => !known.has(slot.id))];
  }

  useLayoutEffect(() => {
    // While the pointer is there the row only gains places: an offer that arrives takes one at
    // the end, and none is given up. Once it has left, the row is whatever is offered now.
    const before = inside.current ? held.current : { order: [], widths: new Map<string, number>() };
    const widths = new Map(before.widths);
    for (const node of row.current?.querySelectorAll<HTMLElement>('[data-choice]') ?? []) {
      widths.set(node.dataset.choice ?? '', node.getBoundingClientRect().width);
    }
    const known = new Set(before.order);
    const arrived = choices.map((choice) => choice.id).filter((id) => !known.has(id));
    held.current = { order: [...before.order, ...arrived], widths };
  });

  const enter = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse') inside.current = true;
  };
  const leave = (): void => {
    if (!inside.current) return;
    inside.current = false;
    redraw();
  };
  return { row, slots, enter, leave };
}

export interface NoticeLineProps {
  readonly item: NoticeItem;
}

export const NoticeLine = memo(function NoticeLine({ item }: NoticeLineProps) {
  const s = useStrings(threadStrings);
  const language = useLanguage();
  const { actions } = useThread();
  const { notice } = item;
  const choices = actions.noticeChoices?.(item) ?? [];
  const { row, slots, enter, leave } = useHeldSlots(choices);
  if (MARKS.has(notice.code) && notice.level === 'info') {
    return (
      <div className="th-rule" role="note">
        <span>{notice.text}</span>
      </div>
    );
  }
  if (isPullNotice(item)) return <PullNotices items={[item]} />;
  const act = mustAct(notice);
  const fix = notice.action ?? null;
  const run = actions.onNoticeAction;
  const tone = notice.level === 'error' ? 'bad' : act || fix !== null ? 'warn' : undefined;
  return (
    <div
      className="th-notice"
      data-tone={tone}
      role={act ? 'alert' : 'note'}
      onPointerEnter={enter}
      onPointerDown={enter}
      onPointerLeave={leave}
    >
      <span className="th-row-lead">
        <Icon name={GLYPH[notice.level]} size={14} />
      </span>
      <span className="th-notice-text">
        {notice.resetsAt !== null ? withoutFinalPeriod(notice.text) : notice.text}
        {notice.resetsAt !== null && (
          <span data-quiet="">
            {/* The dot stays with the sentence it closes; the time may take the next line. */}
            {'\u00a0· '}
            {s.resets(formatReset(notice.resetsAt, Date.now(), language))}
          </span>
        )}
      </span>
      {((fix !== null && run !== undefined) || slots.length > 0) && (
        <span className="th-notice-actions" ref={row}>
          {fix !== null && run !== undefined && (
            <Tooltip label={s.youRunIt(fix.command)} side="top">
              <Button size={24} onClick={() => run(item.id, fix)}>
                {fix.label}
              </Button>
            </Tooltip>
          )}
          {slots.map((slot) =>
            slot.choice !== null ? (
              <Button key={slot.id} size={24} data-choice={slot.id} onClick={slot.choice.onSelect}>
                {slot.choice.label}
              </Button>
            ) : (
              <span
                key={slot.id}
                className="th-notice-slot"
                style={{ width: slot.width }}
                aria-hidden="true"
              />
            ),
          )}
        </span>
      )}
    </div>
  );
});

export interface NoticeGroupProps {
  readonly items: readonly NoticeItem[];
  /** Remembers whether the person opened the group, across unmounts. */
  readonly groupKey?: string;
}

/** Several notices in a row (a session often opens with three): one line that opens. */
export const NoticeGroup = memo(function NoticeGroup({ items, groupKey }: NoticeGroupProps) {
  const s = useStrings(threadStrings);
  const [chosen, setChosen] = useToggle(groupKey);
  const warns = items.some((item) => item.notice.level !== 'info');
  // All of it is about the thread's pull request: said in words, on the line that opens it.
  if (items.every(isPullNotice)) return <PullNotices items={items} />;
  return (
    <Collapsible.Root open={chosen ?? false} onOpenChange={setChosen} className="th-work">
      <Collapsible.Trigger className="th-row">
        <span className="th-row-lead">
          <Icon name={warns ? 'triangle-alert' : 'info'} size={14} className="th-glyph" />
          <Icon name="chevron-right" size={12} className="th-chevron" />
        </span>
        <span className="th-row-name">{s.notices(items.length)}</span>
      </Collapsible.Trigger>
      <Collapsible.Panel className="th-panel">
        <div className="th-notices-list">
          {items.map((item) => (
            <NoticeLine key={item.id} item={item} />
          ))}
        </div>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
});
