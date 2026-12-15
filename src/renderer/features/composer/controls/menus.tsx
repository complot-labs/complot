import type { RefObject } from 'react';
import type { SessionControl } from '../../../../shared/sessions';
import { useStrings } from '../../../lib/i18n';
import { IconButton } from '../../../ui/IconButton';
import { Menu, MenuItem, MenuSub } from '../../../ui/Menu';
import { useOpenSide } from '../../../ui/open-side';
import { composerStrings } from '../strings';
import { accessGlyph } from './model';
import { type ControlScope, OptionRows, usePick } from './parts';

export interface PlusMenuProps {
  /** Each action exists only where it applies: no file list, no "Mention a file". Attach is its own button. */
  readonly onMention: (() => void) | undefined;
  readonly onCommands: (() => void) | undefined;
  /** The editor: the focus returns to it, not to the button, so what was added can be typed after. */
  readonly editor: RefObject<HTMLElement | null>;
  /** The pill: the menu stands clear of it, as the list the text opens does. */
  readonly anchor: RefObject<Element | null>;
}

/** `+`: the ways to point at something for the message, for the pointer. The keyboard has `@` and `/`. */
export function PlusMenu({ onMention, onCommands, editor, anchor }: PlusMenuProps) {
  const s = useStrings(composerStrings);
  const side = useOpenSide('top');
  if (onMention === undefined && onCommands === undefined) return null;
  return (
    <Menu
      side={side}
      align="start"
      anchor={anchor}
      className="composer-add-menu"
      finalFocus={editor}
      trigger={<IconButton label={s.add} icon="plus" tooltipSide="top" data-control="add" />}
    >
      {onMention !== undefined && (
        <MenuItem icon="file" onSelect={onMention} keys="@">
          {s.mentionFile}
        </MenuItem>
      )}
      {onCommands !== undefined && (
        <MenuItem icon="command" onSelect={onCommands} keys="/">
          {s.commands}
        </MenuItem>
      )}
    </Menu>
  );
}

export interface OverflowMenuProps {
  /** Access controls that no longer fit in the row. */
  readonly access: readonly SessionControl[];
  /** The tool's other controls. */
  readonly other: readonly SessionControl[];
  readonly scope: ControlScope;
  /** The pill: the menu opens clear of it, like the menu of "+". */
  readonly anchor?: RefObject<Element | null>;
}

/** The controls that have no place of their own in the row, each under the tool's own noun. */
export function OverflowMenu({ access, other, scope, anchor }: OverflowMenuProps) {
  const s = useStrings(composerStrings);
  const side = useOpenSide('top');
  const pick = usePick(scope);
  if (access.length === 0 && other.length === 0) return null;
  return (
    <Menu
      side={side}
      align="start"
      {...(anchor === undefined ? {} : { anchor, className: 'composer-foot-menu' })}
      trigger={
        <IconButton label={s.moreControls} icon="ellipsis" tooltipSide="top" data-control="more" />
      }
    >
      {access.map((control, index) => (
        <MenuSub key={control.id} icon={accessGlyph(control, index)} label={control.label}>
          <OptionRows
            control={control}
            providerId={scope.provider.id}
            onPick={(id) => pick(control, id)}
          />
        </MenuSub>
      ))}
      {other.map((control) => (
        <MenuSub key={control.id} icon="sliders" label={control.label}>
          <OptionRows
            control={control}
            providerId={scope.provider.id}
            onPick={(id) => pick(control, id)}
          />
        </MenuSub>
      ))}
    </Menu>
  );
}
