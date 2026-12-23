import { type KeyboardEvent, useEffect, useRef } from 'react';
import type { DeskTool, DeskToolId } from '../../../shared/desk';
import { ProviderMark } from '../../assets/marks/ProviderMark';
import { useStrings } from '../../lib/i18n';
import { cx } from '../../ui/cx';
import { Icon } from '../../ui/Icon';
import { Keycap } from '../../ui/Keycap';
import { isModalOpen } from '../../ui/modal-state';
import { settingsDialog } from '../settings/dialog-store';
import { deskStrings } from './strings';

export interface ToolGridProps {
  readonly tools: readonly DeskTool[];
  /** The shell a plain terminal opens, as Windows names it. */
  readonly shell: string;
  /** The empty screen shows them larger than an empty place does. */
  readonly large?: boolean;
  /** 1 to 8 choose, wherever the caret is that writes nothing. */
  readonly keys: boolean;
  readonly onPick: (tool: DeskToolId | null) => void;
  readonly onCancel?: () => void;
}

/** What has the keys when they are nobody's text: a field, a terminal and the side panel keep theirs. */
const THEIRS =
  'input, textarea, select, [contenteditable], .xterm, [data-dock-panel], [role="dialog"]';
const free = (target: EventTarget | null): boolean =>
  !(target instanceof HTMLElement) || target.closest(THEIRS) === null;

/** The tools a terminal can be opened with, and a plain shell after them: one press opens it. */
export function ToolGrid({ tools, shell, large, keys, onPick, onCancel }: ToolGridProps) {
  const s = useStrings(deskStrings);
  const box = useRef<HTMLDivElement>(null);
  // One that is missing and cannot be installed from here is not offered.
  const offered = tools.filter((tool) => tool.installed || tool.install !== null);
  const latest = useRef({ offered, onPick, onCancel });
  latest.current = { offered, onPick, onCancel };

  useEffect(() => {
    if (!keys) return;
    const press = (event: globalThis.KeyboardEvent): void => {
      if (event.ctrlKey || event.altKey || event.metaKey || event.repeat) return;
      if (event.defaultPrevented || !free(event.target)) return;
      if (isModalOpen() || settingsDialog.get().open) return;
      // A menu or a list that is open has the keys: it closes with Escape, and types to find.
      if (document.querySelector('.ui-menu, .ui-popover') !== null) return;
      const now = latest.current;
      if (event.key === 'Escape') {
        if (now.onCancel === undefined) return;
        event.preventDefault();
        now.onCancel();
        return;
      }
      const at = Number(event.key) - 1;
      if (!Number.isInteger(at) || at < 0 || at > now.offered.length) return;
      event.preventDefault();
      now.onPick(now.offered[at]?.id ?? null);
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, [keys]);

  const move = (event: KeyboardEvent): void => {
    const root = box.current;
    if (root === null) return;
    const across = getComputedStyle(root).gridTemplateColumns.split(' ').length;
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: across, ArrowUp: -across }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const cells = [...root.querySelectorAll('button')];
    const at = cells.indexOf(event.target as HTMLButtonElement);
    // The first arrow reaches the first tool, from the box itself.
    (at < 0 ? cells[0] : cells[at + step])?.focus();
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of buttons in rows, not a form's fieldset
    <div
      ref={box}
      role="group"
      aria-label={s.tools}
      tabIndex={-1}
      data-desk-keys=""
      className={cx('desk-tools', large && 'ui-glass')}
      onKeyDown={move}
    >
      {offered.map((tool, index) => (
        <button
          key={tool.id}
          type="button"
          className="desk-tool"
          data-tool={tool.id}
          onClick={() => onPick(tool.id)}
        >
          <span className="desk-tool-mark">
            {large ? (
              <ProviderMark id={tool.id} size={26} />
            ) : (
              <ProviderMark id={tool.id} size={22} />
            )}
          </span>
          <span className="desk-tool-name">
            {tool.installed ? tool.name : s.install(tool.name)}
          </span>
          <Keycap keys={String(index + 1)} />
        </button>
      ))}
      <button type="button" className="desk-tool" data-tool="shell" onClick={() => onPick(null)}>
        <span className="desk-tool-mark">
          <Icon name="terminal" size={large ? 26 : 22} />
        </span>
        <span className="desk-tool-name">{shell}</span>
        <Keycap keys={String(offered.length + 1)} />
      </button>
    </div>
  );
}
