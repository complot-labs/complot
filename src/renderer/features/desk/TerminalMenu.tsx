import type { DeskTerminal } from '../../../shared/desk';
import { useStrings } from '../../lib/i18n';
import { MenuItem, MenuSeparator } from '../../ui/Menu';
import { codeStrings } from '../code/strings';
import { closeLeaf, copyPath, hide, showHidden, toChat } from './actions';
import { type Renaming, renaming } from './renaming';
import { deskStrings } from './strings';

export interface TerminalMenuItemsProps {
  readonly terminal: DeskTerminal;
  /** Where the menu was opened: a new name is written there. */
  readonly at: Renaming['at'];
}

/** What can be done with a terminal. In its head the grid adds its own: splitting, pages, closing. */
export function TerminalMenuItems({ terminal, at }: TerminalMenuItemsProps) {
  const s = useStrings(deskStrings);
  const c = useStrings(codeStrings);
  return (
    <>
      {terminal.chats && (
        <MenuItem icon="message-square" onSelect={() => void toChat(terminal.id)}>
          {s.continueAsChat}
        </MenuItem>
      )}
      <MenuItem icon="pencil" onSelect={() => renaming.set({ id: terminal.id, at })}>
        {c.rename}
      </MenuItem>
      <MenuItem icon="copy" onSelect={() => copyPath(terminal.cwd)}>
        {s.copyPath}
      </MenuItem>
      {at === 'row' && (
        <>
          {terminal.hidden === true ? (
            <MenuItem icon="eye" shortcut="desk.hide" onSelect={() => showHidden(terminal.id)}>
              {s.show}
            </MenuItem>
          ) : (
            <MenuItem icon="eye-off" shortcut="desk.hide" onSelect={() => hide(terminal.id)}>
              {s.hide}
            </MenuItem>
          )}
          <MenuSeparator />
          <MenuItem icon="x" tone="danger" onSelect={() => void closeLeaf(terminal.id)}>
            {s.close}
          </MenuItem>
        </>
      )}
    </>
  );
}
