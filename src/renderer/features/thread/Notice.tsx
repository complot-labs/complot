/**
 * Things the tool or the app says between turns: a limit was reached, the
 * conversation was compacted, the model changed, the process exited. One quiet
 * line each; color only when the person has to do something.
 */
import { Collapsible } from '@base-ui/react/collapsible';
import { memo } from 'react';
import { withoutFinalPeriod } from '../../../shared/wording';
import { useLanguage, useStrings } from '../../lib/i18n';
import { Button } from '../../ui/Button';
import { Icon, type IconName } from '../../ui/Icon';
import { Tooltip } from '../../ui/Tooltip';
import { useThread } from './context';
import { formatReset } from './format';
import { mustAct, type NoticeItem } from './model';
import { useToggle } from './open-state';
import { threadStrings } from './strings';

const GLYPH: Readonly<Record<NoticeItem['notice']['level'], IconName>> = {
  info: 'info',
  warn: 'triangle-alert',
  error: 'circle-alert',
};

/** Notices that mark a point in the conversation rather than say something about it. */
const MARKS = new Set(['compacted']);

export interface NoticeLineProps {
  readonly item: NoticeItem;
}

export const NoticeLine = memo(function NoticeLine({ item }: NoticeLineProps) {
  const s = useStrings(threadStrings);
  const language = useLanguage();
  const { actions } = useThread();
  const { notice } = item;
  if (MARKS.has(notice.code) && notice.level === 'info') {
    return (
      <div className="th-rule" role="note">
        <span>{notice.text}</span>
      </div>
    );
  }
  const act = mustAct(notice);
  const fix = notice.action ?? null;
  const run = actions.onNoticeAction;
  const choices = actions.noticeChoices?.(item) ?? [];
  const tone = notice.level === 'error' ? 'bad' : act || fix !== null ? 'warn' : undefined;
  return (
    <div className="th-notice" data-tone={tone} role={act ? 'alert' : 'note'}>
      <span className="th-row-lead">
        <Icon name={GLYPH[notice.level]} size={14} />
      </span>
      <span className="th-notice-text">
        {notice.resetsAt !== null ? withoutFinalPeriod(notice.text) : notice.text}
        {notice.resetsAt !== null && (
          <span data-quiet="">
            {' · '}
            {s.resets(formatReset(notice.resetsAt, Date.now(), language))}
          </span>
        )}
      </span>
      {((fix !== null && run !== undefined) || choices.length > 0) && (
        <span className="th-notice-actions">
          {fix !== null && run !== undefined && (
            <Tooltip label={s.youRunIt(fix.command)} side="top">
              <Button size={24} onClick={() => run(item.id, fix)}>
                {fix.label}
              </Button>
            </Tooltip>
          )}
          {choices.map((choice) => (
            <Button key={choice.id} size={24} onClick={choice.onSelect}>
              {choice.label}
            </Button>
          ))}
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
