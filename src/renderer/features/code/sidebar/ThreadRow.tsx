import { type MouseEvent, memo } from 'react';
import type { ThreadWorkspace } from '../../../../shared/code';
import type { Thread } from '../../../../shared/sessions';
import { useStrings } from '../../../lib/i18n';
import { ContextMenu } from '../../../ui/ContextMenu';
import { Icon, type IconName } from '../../../ui/Icon';
import { IconButton } from '../../../ui/IconButton';
import { Menu } from '../../../ui/Menu';
import { RelativeTime } from '../../../ui/RelativeTime';
import { Row } from '../../../ui/Row';
import { StateMark } from '../../../ui/StateMark';
import { WorkingIndicator } from '../../motif/indicator/WorkingIndicator';
import { renameThread } from '../actions';
import { activityOf, attentionOf, titleOf } from '../derive';
import { type PullRequestGlyph, setRenaming } from '../state';
import { codeStrings } from '../strings';
import { InlineEdit } from './InlineEdit';
import { ThreadMenuItems } from './menus';

type Tone = 'ok' | 'warn' | 'bad';

/** A pull request in the row: its glyph at the start, in the tone of how it stands. */
const PULL_REQUEST: Readonly<
  Record<PullRequestGlyph, { readonly icon: IconName; readonly tone?: Tone }>
> = {
  conflicts: { icon: 'git-pull-request', tone: 'bad' },
  failed: { icon: 'git-pull-request', tone: 'bad' },
  changes: { icon: 'git-pull-request', tone: 'warn' },
  ready: { icon: 'git-pull-request', tone: 'ok' },
  open: { icon: 'git-pull-request' },
  draft: { icon: 'git-pull-request-draft' },
  merged: { icon: 'git-merge' },
  closed: { icon: 'git-pull-request-closed' },
};

/** The one word at the row's end when there is news to act on or an end to the work; else its time. */
const PULL_REQUEST_WORD: Readonly<
  Partial<
    Record<
      PullRequestGlyph,
      'pullConflicts' | 'pullFailed' | 'pullChanges' | 'pullReady' | 'pullMerged'
    >
  >
> = {
  conflicts: 'pullConflicts',
  failed: 'pullFailed',
  changes: 'pullChanges',
  ready: 'pullReady',
  merged: 'pullMerged',
};

interface GlyphProps {
  readonly thread: Thread;
  readonly workspace: ThreadWorkspace | undefined;
  readonly pullRequest: PullRequestGlyph | undefined;
}

/**
 * The 12 px state of a thread: working, needs the person, its pull request, changes nobody has
 * sent on yet; and, where none of these is true, a dot while it is unread. What tells an unread
 * thread is its name, in the full ink and the medium weight, so news never hides what a thread is.
 */
export function ThreadGlyph({ thread, workspace, pullRequest }: GlyphProps) {
  const s = useStrings(codeStrings);
  const attention = attentionOf(thread, workspace);
  if (attention === 'working') return <WorkingIndicator size={12} label={s.working} />;
  if (attention === 'needs') {
    // A failure needs the person too, but it is not a question: it has the mark of what failed.
    const failed = thread.state === 'failed' || workspace?.state === 'failed';
    return <StateMark state={failed ? 'failed' : 'needs'} label={failed ? s.failed : s.needsYou} />;
  }
  if (thread.archivedAt !== null) return <Icon name="archive" size={12} />;
  if (pullRequest !== undefined) {
    const { icon, tone } = PULL_REQUEST[pullRequest];
    return (
      <span className="code-mark" data-tone={tone}>
        <Icon name={icon} size={12} />
      </span>
    );
  }
  const changes = workspace?.changes ?? null;
  if (changes !== null && changes.files > 0) return <Icon name="file-diff" size={12} />;
  if (thread.unread) return <StateMark state="unread" />;
  if (workspace?.pinned === true) return <Icon name="pin" size={12} />;
  return null;
}

export interface ThreadRowProps extends GlyphProps {
  /** This thread is the one on screen. */
  readonly open: boolean;
  /** Picked with Ctrl or Shift. */
  readonly chosen: boolean;
  /** The ids picked together with this row, when it is one of them. */
  readonly together: readonly string[];
  readonly renaming: boolean;
  readonly onPick: (threadId: string, event: MouseEvent) => void;
}

/**
 * A thread in the sidebar: its state, its title, and at its end when it was last worked in, or how
 * its pull request stands when that is news. How much it changed is in the row's tip and in the
 * header, not here: two coloured figures on half the rows were the loudest thing in the list.
 */
export const ThreadRow = memo(function ThreadRow({
  thread,
  workspace,
  pullRequest,
  open,
  chosen,
  together,
  renaming,
  onPick,
}: ThreadRowProps) {
  const s = useStrings(codeStrings);
  const title = titleOf(thread, workspace, s.newThread);
  const glyph = <ThreadGlyph thread={thread} workspace={workspace} pullRequest={pullRequest} />;

  if (renaming) {
    // The same wrapper as the row at rest: it carries the step a thread sits inside its project.
    return (
      <div className="code-row">
        <div className="ui-row" data-size="28" data-selected="">
          <span className="ui-row-lead">{glyph}</span>
          <InlineEdit
            value={title}
            label={s.rename}
            onCommit={(text) => void renameThread(thread.id, text)}
            onDone={() => setRenaming(null)}
          />
        </div>
      </div>
    );
  }

  const word =
    pullRequest === undefined ||
    thread.archivedAt !== null ||
    attentionOf(thread, workspace) !== null
      ? undefined
      : PULL_REQUEST_WORD[pullRequest];
  const meta =
    word === undefined || pullRequest === undefined ? (
      <RelativeTime date={activityOf(thread, workspace)} />
    ) : (
      <span className="code-mark" data-tone={PULL_REQUEST[pullRequest].tone}>
        {s[word]}
      </span>
    );
  const unread = thread.unread && thread.archivedAt === null;
  const menu = <ThreadMenuItems thread={thread} workspace={workspace} together={together} />;

  return (
    <ContextMenu menu={menu}>
      <div
        className="code-row"
        data-thread={thread.id}
        data-archived={thread.archivedAt !== null ? '' : undefined}
        data-unread={unread ? '' : undefined}
        data-attention={attentionOf(thread, workspace) ?? undefined}
      >
        <Row
          leading={glyph}
          title={
            unread ? (
              <>
                {title}
                <span className="sr-only" role="img" aria-label={s.unread} />
              </>
            ) : (
              title
            )
          }
          trailing={<span className="code-row-meta">{meta}</span>}
          actions={
            <Menu align="start" trigger={<IconButton size={24} icon="ellipsis" label={s.more} />}>
              {menu}
            </Menu>
          }
          selected={open || chosen}
          onClick={(event) => onPick(thread.id, event)}
        />
      </div>
    </ContextMenu>
  );
});
