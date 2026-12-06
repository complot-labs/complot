import type { CSSProperties } from 'react';
import { cx } from '../../ui/cx';
import { Icon } from '../../ui/Icon';
import { MARKS, type ProviderMarkId } from './marks';

export type { ProviderMarkId } from './marks';

export const PROVIDER_MARK_IDS = Object.keys(MARKS) as readonly ProviderMarkId[];

export interface ProviderMarkProps {
  /**
   * `claude`, `codex`, `grok`, `opencode`, `antigravity`, `cursor` or `github`. Any
   * other id draws the generic glyph, so a tool without a mark still has one.
   */
  readonly id: string;
  /** The mark's edge. 14 inside the 16 px slot of rows and menus. */
  readonly size?: number;
  /**
   * The mark in its maker's own color, only where the provider is the subject
   * (its account card, the model picker's header). Everywhere else it is the
   * text color.
   */
  readonly brand?: boolean;
  /** Names the mark when nothing next to it does. */
  readonly label?: string;
  readonly className?: string;
}

function isMark(id: string): id is ProviderMarkId {
  return Object.hasOwn(MARKS, id);
}

/**
 * Identifies the tool a person picked. The shape is the maker's, unmodified;
 * it is never animated and never decoration.
 */
export function ProviderMark({ id, size = 14, brand, label, className }: ProviderMarkProps) {
  const naming =
    label === undefined ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label };
  return (
    <span
      className={cx('ui-mark', className)}
      data-mark={isMark(id) ? id : 'generic'}
      data-brand={brand ? '' : undefined}
      style={{ '--mark-slot': `${size + 2}px` } as CSSProperties}
      {...naming}
    >
      {isMark(id) ? (
        <svg
          width={size}
          height={size}
          viewBox={MARKS[id].viewBox}
          fill="currentColor"
          aria-hidden="true"
        >
          {MARKS[id].paths.map((path) => (
            <path
              key={path.d}
              d={path.d}
              {...('opacity' in path ? { fillOpacity: path.opacity } : {})}
            />
          ))}
        </svg>
      ) : (
        <Icon name="square-terminal" size={size} />
      )}
    </span>
  );
}
