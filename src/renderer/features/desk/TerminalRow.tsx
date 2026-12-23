import { memo } from 'react';
import type { DeskTerminal } from '../../../shared/desk';
import { useStrings } from '../../lib/i18n';
import { ContextMenu } from '../../ui/ContextMenu';
import { IconButton } from '../../ui/IconButton';
import { Menu } from '../../ui/Menu';
import { RelativeTime } from '../../ui/RelativeTime';
import { Row } from '../../ui/Row';
import { StateMark } from '../../ui/StateMark';
import { InlineEdit } from '../code/sidebar/InlineEdit';
import { codeStrings } from '../code/strings';
import { WorkingIndicator } from '../motif/indicator/WorkingIndicator';
import { rename } from './actions';
import { stopRenaming } from './renaming';
import { deskStrings } from './strings';
import { TerminalMenuItems } from './TerminalMenu';
import { ToolMark } from './ToolMark';

export interface TerminalRowProps {
  readonly terminal: DeskTerminal;
  /** It has the keys on the screen of now. */
  readonly open: boolean;
  readonly renaming: boolean;
  readonly onOpen: (id: string) => void;
}

/** What a terminal does, at the end of its row: it works, it waits for the person, or since when it rests. */
function Trail({ terminal }: { readonly terminal: DeskTerminal }) {
  const s = useStrings(deskStrings);
  if (terminal.state === 'working' || terminal.state === 'starting') {
    return <WorkingIndicator size={12} pattern="work" label={s.working} />;
  }
  if (terminal.state === 'needs') return <StateMark state="needs" label={s.needsYou} size={14} />;
  return <RelativeTime date={terminal.activeAt} />;
}

/** A terminal in the sidebar: its tool's mark, its name, and what it does. */
export const TerminalRow = memo(function TerminalRow({
  terminal,
  open,
  renaming,
  onOpen,
}: TerminalRowProps) {
  const c = useStrings(codeStrings);
  const mark = <ToolMark tool={terminal.tool} />;
  if (renaming) {
    return (
      <div className="code-row desk-row">
        <div className="ui-row" data-size="28" data-selected="">
          <span className="ui-row-lead">{mark}</span>
          <InlineEdit
            value={terminal.title}
            label={c.rename}
            onCommit={(text) => void rename(terminal.id, text)}
            onDone={stopRenaming}
          />
        </div>
      </div>
    );
  }
  const menu = <TerminalMenuItems terminal={terminal} at="row" />;
  return (
    <ContextMenu menu={menu}>
      <div
        className="code-row desk-row"
        data-terminal={terminal.id}
        data-unread={terminal.unread ? '' : undefined}
        data-attention={terminal.state === 'needs' ? 'needs' : undefined}
      >
        <Row
          leading={mark}
          title={
            terminal.unread ? (
              <>
                {terminal.title}
                <span className="sr-only" role="img" aria-label={c.unread} />
              </>
            ) : (
              terminal.title
            )
          }
          selected={open}
          trailing={
            <span className="code-row-meta">
              <Trail terminal={terminal} />
            </span>
          }
          actions={
            <Menu align="start" trigger={<IconButton size={24} icon="ellipsis" label={c.more} />}>
              {menu}
            </Menu>
          }
          onClick={() => onOpen(terminal.id)}
        />
      </div>
    </ContextMenu>
  );
});
