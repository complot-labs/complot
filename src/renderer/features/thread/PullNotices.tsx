import { useStrings } from '../../lib/i18n';
import { Icon, type IconName } from '../../ui/Icon';
import { useThread } from './context';
import type { NoticeItem } from './model';
import { PREFIX, pullSaid } from './pull-notices';
import { threadStrings } from './strings';

/**
 * What the app noted of the thread's pull request, as one line in words that
 * opens it: "Pull request #7 · checks failed · changes requested". Several in
 * a row are one line, and each fact is said once, however many times it came.
 */

export function PullNotices({ items }: { readonly items: readonly NoticeItem[] }) {
  const s = useStrings(threadStrings);
  const { actions } = useThread();
  const said = pullSaid(items);
  const last = items.at(-1);
  if (last === undefined) return null;
  const words = {
    checksFailed: s.pullChecksFailed,
    conflicts: s.pullConflicts,
    changesRequested: s.pullChangesRequested,
    notMerged: s.pullNotMerged,
    newComments: s.pullComments,
  };
  // One notice says it in full; of several that ended with a merge, the merge is what is left to say.
  const text =
    items.length === 1 || said.over !== null || said.facts.length === 0
      ? (items.findLast((item) => said.over === null || item.notice.code === PREFIX + said.over)
          ?.notice.text ?? last.notice.text)
      : [s.pullNumber(said.number), ...said.facts.map((fact) => words[fact])].join(' · ');
  const icon: IconName =
    said.over === 'merged'
      ? 'git-merge'
      : said.over === 'closed'
        ? 'git-pull-request-closed'
        : 'git-pull-request';
  const calm = said.over !== null || said.facts.every((fact) => fact === 'newComments');
  const open = actions.onOpenPullRequest;
  const inside = (
    <>
      <span className="th-row-lead">
        <Icon name={icon} size={14} />
      </span>
      <span className="th-notice-text">{text}</span>
    </>
  );
  const props = {
    'data-tone': calm ? undefined : 'warn',
    'data-notice': 'pullRequest',
    title: items.length === 1 ? undefined : items.map((item) => item.notice.text).join('\n'),
  };
  return open === undefined ? (
    <div className="th-notice" role="note" {...props}>
      {inside}
    </div>
  ) : (
    <button type="button" className="th-notice th-notice-open" onClick={() => open()} {...props}>
      {inside}
      <Icon name="chevron-right" size={12} className="th-notice-go" />
    </button>
  );
}
