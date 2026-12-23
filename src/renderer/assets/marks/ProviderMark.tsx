import { type CSSProperties, createElement, type ReactNode, useId, useMemo } from 'react';
import { cx } from '../../ui/cx';
import { Icon } from '../../ui/Icon';
import { MARKS, type MarkNode, type ProviderMarkId } from './marks';

export type { ProviderMarkId } from './marks';

export const PROVIDER_MARK_IDS = Object.keys(MARKS) as readonly ProviderMarkId[];

export interface ProviderMarkProps {
  /**
   * `claude`, `codex`, `grok`, `opencode`, `antigravity`, `cursor`, `github` or `pi`. Any
   * other id draws the generic glyph, so a tool without a mark still has one.
   */
  readonly id: string;
  /** The mark's edge. 14 inside the 16 px slot of rows and menus. */
  readonly size?: number;
  /** Names the mark when nothing next to it does. */
  readonly label?: string;
  readonly className?: string;
}

function isMark(id: string): id is ProviderMarkId {
  return Object.hasOwn(MARKS, id);
}

/** The file's attribute names that React spells otherwise. */
const PROP: Readonly<Record<string, string>> = {
  'fill-opacity': 'fillOpacity',
  'fill-rule': 'fillRule',
  'clip-rule': 'clipRule',
  'color-interpolation-filters': 'colorInterpolationFilters',
  'mask-type': 'maskType',
};

/** `mask-type:alpha` → `{ maskType: 'alpha' }`. */
function styleOf(text: string): Record<string, string> {
  const style: Record<string, string> = {};
  for (const part of text.split(';')) {
    const at = part.indexOf(':');
    if (at < 0) continue;
    const name = part.slice(0, at).trim();
    style[PROP[name] ?? name] = part.slice(at + 1).trim();
  }
  return style;
}

/**
 * One element of a mark, as the file has it. Ids get the instance's suffix (and every
 * `url(#…)` that points at them), so two marks on a page never share a mask or a filter.
 * A color held by a token is a style, since an attribute cannot read a custom property.
 */
function draw(node: MarkNode, key: number, scope: string): ReactNode {
  const props: Record<string, unknown> = { key };
  const style: Record<string, string> = {};
  for (const [name, raw] of Object.entries(node.attrs)) {
    if (name === 'style') {
      Object.assign(style, styleOf(raw));
      continue;
    }
    const value =
      name === 'id' ? `${raw}-${scope}` : raw.replace(/url\(#([^)]+)\)/g, `url(#$1-${scope})`);
    const prop = PROP[name] ?? name;
    if (value.startsWith('var(')) style[prop] = value;
    else props[prop] = value;
  }
  if (Object.keys(style).length > 0) props.style = style;
  return createElement(
    node.tag,
    props,
    ...(node.children ?? []).map((child, index) => draw(child, index, scope)),
  );
}

/**
 * Identifies the tool a person picked, in its maker's own colors: a one-color mark in the
 * maker's color for the mode (`--mark-<id>`), a full-color mark as its file draws it. The
 * shape is the maker's, unmodified; it is never animated, tinted or dimmed, and never decoration.
 */
export function ProviderMark({ id, size = 14, label, className }: ProviderMarkProps) {
  const scope = useId().replace(/[^\w-]/g, '');
  const mark = isMark(id) ? MARKS[id] : null;
  const nodes = useMemo(
    () => (mark === null ? null : mark.nodes.map((node, index) => draw(node, index, scope))),
    [mark, scope],
  );
  const naming =
    label === undefined ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label };
  return (
    <span
      className={cx('ui-mark', className)}
      data-mark={mark === null ? 'generic' : id}
      style={{ '--mark-slot': `${size + 2}px` } as CSSProperties}
      {...naming}
    >
      {mark === null ? (
        <Icon name="square-terminal" size={size} />
      ) : (
        <svg
          width={size}
          height={size}
          viewBox={mark.viewBox}
          fill={mark.colors === 'one' ? 'currentColor' : 'none'}
          aria-hidden="true"
          style={mark.colors === 'one' ? { color: `var(--mark-${id})` } : undefined}
        >
          {nodes}
        </svg>
      )}
    </span>
  );
}
