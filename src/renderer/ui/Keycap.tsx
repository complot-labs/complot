import { useSetting } from '../lib/settings';
import type { ShortcutId } from '../registries/shortcuts';
import { cx } from './cx';
import { bindingOf, splitBinding } from './keys';

export interface KeycapProps {
  /** A shortcut id from the registry: shows the person's current binding. */
  readonly shortcut?: ShortcutId;
  /** Literal keys, e.g. `Ctrl+K` or `Enter`, when no registered shortcut stands behind them. */
  readonly keys?: string;
  readonly className?: string;
}

/** Shortcuts are shown as keycaps, in tooltips and menus. Renders nothing when there is no binding. */
export function Keycap({ shortcut, keys, className }: KeycapProps) {
  // Subscribed, so a keycap follows a binding the moment it is changed.
  useSetting('shortcuts.bindings');
  const binding = shortcut === undefined ? (keys ?? '') : bindingOf(shortcut);
  const caps = splitBinding(binding);
  if (caps.length === 0) return null;
  return (
    <kbd className={cx('ui-keys', className)} aria-label={binding}>
      {caps.map((cap, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a binding is a fixed, ordered list of keys
        <span key={index} className="ui-key" aria-hidden="true">
          <span>{cap}</span>
        </span>
      ))}
    </kbd>
  );
}
