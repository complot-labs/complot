import type { TerminalInfo } from '../../../shared/terminal';
import { getSetting } from '../../lib/settings';
import { terminalSize } from '../terminal/measure';
import { terminalLook } from '../terminal/theme';

/** The columns and rows of a terminal that will be drawn in this box (`.terminal-host`). */
export function sizeOf(box: Element | null): Pick<TerminalInfo, 'cols' | 'rows'> | null {
  if (box === null || box.clientWidth === 0 || box.clientHeight === 0) return null;
  const chosen = getSetting('terminal.fontFamily').trim();
  return terminalSize(
    { width: box.clientWidth, height: box.clientHeight },
    {
      family: chosen === '' ? terminalLook().get().monospace : chosen,
      size: getSetting('terminal.fontSize'),
      linePx: getSetting('terminal.lineHeight'),
    },
  );
}
