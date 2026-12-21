import { type MouseEvent, memo, useRef } from 'react';
import type { ThreadWorkspace } from '../../../../shared/code';
import type { Thread } from '../../../../shared/sessions';
import { useStrings } from '../../../lib/i18n';
import { ContextMenu } from '../../../ui/ContextMenu';
import { Icon, type IconName } from '../../../ui/Icon';
import { IconButton } from '../../../ui/IconButton';
import { Menu } from '../../../ui/Menu';
import { RelativeTime } from '../../../ui/RelativeTime';
import { Row } from '../../../ui/Row';
import { WorkingIndicator } from '../../motif/indicator/WorkingIndicator';
import { renameThread } from '../actions';
import { activityOf, attentionOf, titleOf } from '../derive';
import { type PullRequestGlyph, setRenaming } from '../state';
import { codeStrings } from '../strings';
import { InlineEdit } from './InlineEdit';
import { ThreadMenuItems } from './menus';

const PULL_REQUEST_ICON: Readonly<Record<PullRequestGlyph, IconName>> = {
  open: 'git-pull-request',
  draft: 'git-pull-request-draft',
  merged: 'git-merge',
  closed: 'git-pull-request-closed',
};

const MINUS = '\u2212';

interface GlyphProps {
  readonly thread: Thread;
  readonly workspace: ThreadWorkspace | undefined;
  readonly pullRequest: PullRequestGlyph | undefined;
}

/** The 12 px state of a thread: working, needs the person, unread, its pull request, or nothing. */
export function ThreadGlyph({ thread, workspace, pullRequest }: GlyphProps) {
  const s = useStrings(codeStrings);
  const attention = attentionOf(thread, workspace);
  // Its nine dots become one, once, as the turn ends or stops for the person: seen from the corner
  // of the eye. A dot that was already there when the row came on screen is simply there.
  const before = useRef(attention);
  const landed = useRef(false);
  if (before.current !== attention) {
    landed.current = before.current === 'working';
    before.current = attention;
  }
  const landing = landed.current ? '' : undefined;
  if (attention === 'working') return <WorkingIndicator size={12} label={s.working} />;
  if (attention === 'needs') {
    // A failure needs the person too, but it is not a question: it reads in the tone of what failed.
    const failed = thread.state === 'failed' || workspace?.state === 'failed';
    return (
      <span
        className="code-dot"
        data-tone={failed ? 'bad' : 'warn'}
        data-landing={landing}
        role="img"
        aria-label={failed ? s.failed : s.needsYou}
      />
    );
  }
  if (thread.unread && thread.archivedAt === null) {
    return (
      <span
        className="code-dot"
        data-tone="accent"
        data-landing={landing}
        role="img"
        aria-label={s.unread}
      />
    );
  }
  if (thread.archivedAt !== null) return <Icon name="archive" size={12} />;
  if (pullRequest !== undefined) return <Icon name={PULL_REQUEST_ICON[pullRequest]} size={12} />;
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
  /** Shown at the end instead of the time: the project, in the lists that mix projects. */
  readonly place?: string;
  readonly onPick: (threadId: string, event: MouseEvent) => void;
}

/** A thread in the sidebar: its state, its title, and when it was last worked in or what it changed. */
export const ThreadRow = memo(function ThreadRow({
  thread,
  workspace,
  pullRequest,
  open,
  chosen,
  together,
  renaming,
  place,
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

  const changes = workspace?.changes ?? null;
  const meta =
    place !== undefined ? (
      <span className="code-row-place">{place}</span>
    ) : changes !== null && (changes.added > 0 || changes.removed > 0) ? (
      <span className="code-counts">
        {changes.added > 0 && <span className="code-add">+{changes.added}</span>}
        {changes.removed > 0 && (
          <span className="code-del">
            {MINUS}
            {changes.removed}
          </span>
        )}
      </span>
    ) : (
      <RelativeTime date={activityOf(thread, workspace)} />
    );
  const menu = <ThreadMenuItems thread={thread} workspace={workspace} together={together} />;

  return (
    <ContextMenu menu={menu}>
      <div
        className="code-row"
        data-thread={thread.id}
        data-archived={thread.archivedAt !== null ? '' : undefined}
      >
        <Row
          leading={glyph}
          title={title}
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
