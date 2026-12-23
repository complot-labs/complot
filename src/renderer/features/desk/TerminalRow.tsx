import { memo } from 'react';
import type { DeskTerminal } from '../../../shared/desk';
import { useStrings } from '../../lib/i18n';
import { ContextMenu } from '../../ui/ContextMenu';
import { Icon } from '../../ui/Icon';
import { IconButton } from '../../ui/IconButton';
import { Menu } from '../../ui/Menu';
import { Row } from '../../ui/Row';
import { InlineEdit } from '../code/sidebar/InlineEdit';
import { codeStrings } from '../code/strings';
import { rename } from './actions';
import { stopRenaming } from './renaming';
import { deskStrings } from './strings';
import { TerminalMenuItems } from './TerminalMenu';
import { ToolMark } from './ToolMark';
import { Trail } from './Trail';

export interface TerminalRowProps {
  readonly terminal: DeskTerminal;
  /** It has the keys on the screen of now. */
  readonly open: boolean;
  readonly renaming: boolean;
  readonly onOpen: (id: string) => void;
}

/** A terminal in the sidebar: its tool's mark, its name, and what it does. */
export const TerminalRow = memo(function TerminalRow({
  terminal,
  open,
  renaming,
  onOpen,
}: TerminalRowProps) {
  const c = useStrings(codeStrings);
  const s = useStrings(deskStrings);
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
        data-hidden={terminal.hidden === true ? '' : undefined}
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
              {terminal.hidden === true && (
                <span className="desk-row-hidden" role="img" aria-label={s.hidden}>
                  <Icon name="eye-off" size={12} />
                </span>
              )}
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
