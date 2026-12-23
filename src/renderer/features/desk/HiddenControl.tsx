import type { DeskTerminal } from '../../../shared/desk';
import { useStrings } from '../../lib/i18n';
import { ChevronControl } from '../../ui/ChevronControl';
import { Menu, MenuItem, MenuSeparator } from '../../ui/Menu';
import { showAll, showHidden, useDeskPlace } from './actions';
import { hiddenIn } from './model';
import { useDeskData } from './state';
import { deskStrings } from './strings';
import { ToolMark } from './ToolMark';

/** The hidden terminals of the screen one is on, the oldest first. */
export function useHidden(): readonly DeskTerminal[] {
  const place = useDeskPlace();
  const { terminals } = useDeskData();
  return place === null ? [] : hiddenIn(terminals.values(), place);
}

/** How many are hidden, in the window's bar while there are some: it opens them to choose from. */
export function HiddenControl() {
  const s = useStrings(deskStrings);
  const place = useDeskPlace();
  const hidden = useHidden();
  if (place === null || hidden.length === 0) return null;
  const needs = hidden.some((terminal) => terminal.state === 'needs');
  return (
    <Menu
      align="end"
      trigger={
        <ChevronControl
          icon="eye-off"
          label={hidden.length}
          data-control="hidden"
          aria-label={
            needs ? `${s.hiddenCount(hidden.length)}, ${s.needsYou}` : s.hiddenCount(hidden.length)
          }
          {...(needs ? { tone: 'warn' as const } : {})}
        />
      }
    >
      {hidden.map((terminal) => (
        <MenuItem
          key={terminal.id}
          leading={<ToolMark tool={terminal.tool} />}
          onSelect={() => showHidden(terminal.id)}
        >
          {terminal.title}
          {terminal.state === 'needs' && (
            <>
              {' '}
              <span className="desk-needs">{s.needsYou}</span>
            </>
          )}
        </MenuItem>
      ))}
      {hidden.length > 1 && (
        <>
          <MenuSeparator />
          <MenuItem icon="eye" onSelect={() => showAll(place)}>
            {s.showAll}
          </MenuItem>
        </>
      )}
    </Menu>
  );
}
