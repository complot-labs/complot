import { useState } from 'react';
import type { ThreadWorkspace } from '../../../shared/code';
import type { Thread } from '../../../shared/sessions';
import { useStrings } from '../../lib/i18n';
import { PanelToggle, useHeaderNames } from '../shell';
import { renameThread } from './actions';
import { titleOf } from './derive';
import { InlineEdit } from './sidebar/InlineEdit';
import { codeStrings } from './strings';
import { type ThreadContext, useHeaderItems } from './workbench';

export interface ThreadHeaderProps {
  readonly thread: Thread;
  readonly workspace: ThreadWorkspace | undefined;
  readonly context: ThreadContext;
  /** A side panel exists for this thread: its toggle is drawn. */
  readonly hasPanel: boolean;
  /** The thread is scrolled: the header gets its line. */
  readonly scrolled: boolean;
}

/**
 * The thread header: the title, the one thing that leads on this screen (double-click renames
 * it); on the right whatever is mounted through the seam (what changed beside the Git button),
 * then the side-panel toggle. Where the thread runs is written under its message box.
 */
export function ThreadHeader({
  thread,
  workspace,
  context,
  hasPanel,
  scrolled,
}: ThreadHeaderProps) {
  const s = useStrings(codeStrings);
  // The title is written here, so the title bar's path does not write it again.
  useHeaderNames('code');
  const items = useHeaderItems();
  const [editing, setEditing] = useState<string | null>(null);
  const title = titleOf(thread, workspace, s.newThread);
  return (
    <header
      className="code-head ui-glass"
      data-weight="bar"
      data-scrolled={scrolled ? '' : undefined}
    >
      <div className="code-head-title">
        {editing === thread.id ? (
          <InlineEdit
            className="code-title-edit"
            value={title}
            label={s.rename}
            onCommit={(text) => void renameThread(thread.id, text)}
            onDone={() => setEditing(null)}
          />
        ) : (
          <h1 className="code-title" onDoubleClick={() => setEditing(thread.id)}>
            {title}
          </h1>
        )}
      </div>
      <div className="code-head-tools">
        {items.map((item) => (
          <item.Component key={item.id} context={context} />
        ))}
        {hasPanel && <PanelToggle />}
      </div>
    </header>
  );
}

/** The header while the host makes the thread: its name, where it will stay. */
export function StartingHeader({ title }: { readonly title: string }) {
  useHeaderNames('code');
  return (
    <header className="code-head ui-glass" data-weight="bar">
      <div className="code-head-title">
        <h1 className="code-title">{title}</h1>
      </div>
    </header>
  );
}
