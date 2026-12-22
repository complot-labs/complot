import { Menu as Base } from '@base-ui/react/menu';
import {
  createContext,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useContext,
  useRef,
  useState,
} from 'react';
import { useStrings } from '../lib/i18n';
import type { ShortcutId } from '../registries/shortcuts';
import { GLYPH_OFFSET, useClearAnchor } from './clear-anchor';
import { cx } from './cx';
import { Icon, type IconName } from './Icon';
import { Keycap } from './Keycap';
import { uiStrings } from './strings';
import { type Align, type Side, Tooltip } from './Tooltip';

export interface MenuProps {
  /** The element that opens the menu: a Button, an IconButton, a ChevronControl. */
  readonly trigger: ReactElement<Record<string, unknown>>;
  readonly children: ReactNode;
  readonly side?: Side;
  readonly align?: Align;
  /** What the menu is placed against, when its trigger sits inside a surface the menu must clear. */
  readonly anchor?: RefObject<Element | null>;
  /** The box its trigger sits in, which the menu clears while it stays in line with the trigger. */
  readonly clearOf?: RefObject<Element | null>;
  /** A filter row on top. Use it when the menu has more than ten items. */
  readonly filter?: boolean;
  /** Names the filter field, e.g. "Filter models". */
  readonly filterLabel?: string;
  readonly open?: boolean;
  /** Made by the press that opens it: it is there open. */
  readonly startOpen?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  /** Where the focus goes when the menu closes, instead of back to the trigger (a text field the menu acts on). */
  readonly finalFocus?: RefObject<HTMLElement | null>;
  readonly className?: string;
}

/**
 * A menu: rows of one icon and one short label. No descriptions, no second
 * lines, no footers. Compose it from `MenuItem`, `MenuCheckItem`,
 * `MenuRadioGroup` + `MenuRadioItem`, `MenuSub`, `MenuSeparator`, `MenuGroup`.
 */
export function Menu({
  trigger,
  children,
  side = 'bottom',
  align = 'start',
  anchor,
  clearOf,
  filter = false,
  filterLabel,
  open,
  startOpen = false,
  onOpenChange,
  finalFocus,
  className,
}: MenuProps) {
  const pressed = useRef<HTMLButtonElement>(null);
  const clear = useClearAnchor(pressed, clearOf);
  const root = (
    <Base.Root
      defaultOpen={startOpen}
      {...(open === undefined ? {} : { open })}
      {...(onOpenChange === undefined
        ? {}
        : { onOpenChange: (next: boolean) => onOpenChange(next) })}
    >
      <Base.Trigger ref={pressed} render={trigger} />
      <Base.Portal>
        <Base.Positioner
          className="ui-positioner"
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={8}
          {...(clear !== undefined
            ? { anchor: clear, alignOffset: align === 'start' ? GLYPH_OFFSET : 0 }
            : anchor === undefined
              ? {}
              : { anchor })}
        >
          <Base.Popup
            className={cx('ui-menu ui-glass', className)}
            data-weight="thick"
            {...(finalFocus === undefined ? {} : { finalFocus })}
          >
            <MenuBody filter={filter} filterLabel={filterLabel}>
              {children}
            </MenuBody>
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
  return filter ? <FilterScope>{root}</FilterScope> : root;
}

const Filtering = createContext(false);

/** Holds the query so the list can hide its separators and labels while filtering. */
function FilterScope({ children }: { readonly children: ReactNode }) {
  const [query, setQuery] = useState('');
  return (
    <Base.FilterProvider value={query} onValueChange={(next) => setQuery(next)} autoHighlight>
      <Filtering value={query.trim() !== ''}>{children}</Filtering>
    </Base.FilterProvider>
  );
}

/** The inside of a menu popup, shared by Menu, ContextMenu and submenus. */
export function MenuBody({
  filter,
  filterLabel,
  children,
}: {
  readonly filter: boolean;
  readonly filterLabel: string | undefined;
  readonly children: ReactNode;
}) {
  const s = useStrings(uiStrings);
  const filtering = useContext(Filtering);
  if (!filter) return <div className="ui-menu-list">{children}</div>;
  return (
    <>
      <div className="ui-menu-filter">
        <Icon name="search" />
        <Base.Input aria-label={filterLabel ?? s.filter} placeholder={filterLabel ?? s.filter} />
      </div>
      {/* Only an answer to what was typed: a list that is empty or still loading says so itself. */}
      {filtering && <Base.Empty className="ui-menu-empty">{s.noMatches}</Base.Empty>}
      <Base.List className="ui-menu-list" data-filtering={filtering ? '' : undefined}>
        {children}
      </Base.List>
    </>
  );
}

interface ItemCommon {
  readonly icon?: IconName;
  /** A custom leading glyph, such as a provider mark, instead of `icon`. */
  readonly leading?: ReactNode;
  /** One short label. */
  readonly children: ReactNode;
  readonly disabled?: boolean;
}

function Lead({ icon, leading }: Pick<ItemCommon, 'icon' | 'leading'>) {
  if (leading !== undefined) return <>{leading}</>;
  return icon === undefined ? null : <Icon name={icon} />;
}

export interface MenuItemProps extends ItemCommon {
  readonly onSelect?: () => void;
  /** The shortcut that does the same, shown as a keycap. */
  readonly shortcut?: ShortcutId;
  readonly keys?: string;
  /** Marks the current value with a check at the end. */
  readonly current?: boolean;
  /** A destructive action: the failure color. */
  readonly tone?: 'danger';
  /** Keep the menu open after the press. */
  readonly keepOpen?: boolean;
}

export function MenuItem({
  icon,
  leading,
  children,
  disabled,
  onSelect,
  shortcut,
  keys,
  current,
  tone,
  keepOpen,
}: MenuItemProps) {
  return (
    <Base.Item
      className="ui-menu-item"
      data-tone={tone}
      disabled={disabled}
      closeOnClick={!keepOpen}
      onClick={() => onSelect?.()}
    >
      <Lead icon={icon} leading={leading} />
      <span className="ui-label">{children}</span>
      {current ? (
        <span className="ui-menu-trail">
          <Icon name="check" />
        </span>
      ) : (
        (shortcut !== undefined || keys !== undefined) && (
          <span className="ui-menu-trail">
            <Keycap
              {...(shortcut === undefined ? {} : { shortcut })}
              {...(keys === undefined ? {} : { keys })}
            />
          </span>
        )
      )}
    </Base.Item>
  );
}

export interface MenuCheckItemProps extends ItemCommon {
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
}

/** A toggle inside a menu. The menu stays open so several can be flipped. */
export function MenuCheckItem({
  icon,
  leading,
  children,
  disabled,
  checked,
  onCheckedChange,
}: MenuCheckItemProps) {
  return (
    <Base.CheckboxItem
      className="ui-menu-item"
      disabled={disabled}
      checked={checked}
      onCheckedChange={(next) => onCheckedChange(next)}
    >
      <Lead icon={icon} leading={leading} />
      <span className="ui-label">{children}</span>
      <Base.CheckboxItemIndicator className="ui-menu-trail">
        <Icon name="check" />
      </Base.CheckboxItemIndicator>
    </Base.CheckboxItem>
  );
}

export interface MenuRadioGroupProps<T extends string> {
  readonly value: T | null;
  readonly onValueChange: (value: T) => void;
  /** Shown only in menus with more than seven items. */
  readonly label?: string;
  readonly children: ReactNode;
}

/** One of several; the current one carries the check. */
export function MenuRadioGroup<T extends string>({
  value,
  onValueChange,
  label,
  children,
}: MenuRadioGroupProps<T>) {
  return (
    <Base.RadioGroup value={value} onValueChange={(next) => onValueChange(next as T)}>
      {label !== undefined && <Base.GroupLabel className="ui-menu-label">{label}</Base.GroupLabel>}
      {children}
    </Base.RadioGroup>
  );
}

export interface MenuRadioItemProps extends ItemCommon {
  readonly value: string;
  /** Keep the menu open after choosing. By default a choice closes it. */
  readonly keepOpen?: boolean;
  /** A value that widens what may happen (`warn`) or removes the limits (`danger`). */
  readonly tone?: 'warn' | 'danger';
  /** Said beside the row on hover or focus: why it cannot be picked, or its owner's description. */
  readonly tip?: ReactNode;
  /** The row's second words, after its label in the second ink. */
  readonly detail?: string;
}

export function MenuRadioItem({
  icon,
  leading,
  children,
  disabled,
  value,
  keepOpen,
  tone,
  tip,
  detail,
}: MenuRadioItemProps) {
  const item = (
    <Base.RadioItem
      className="ui-menu-item"
      data-tone={tone}
      data-tip={tip === undefined ? undefined : ''}
      disabled={disabled}
      value={value}
      closeOnClick={!keepOpen}
    >
      <Lead icon={icon} leading={leading} />
      <span className="ui-label">
        {children}
        {/* A space between: the row's name reads as two words, not one run of letters. */}
        {detail !== undefined && (
          <>
            {' '}
            <span className="ui-menu-detail">{detail}</span>
          </>
        )}
      </span>
      <Base.RadioItemIndicator className="ui-menu-trail">
        <Icon name="check" />
      </Base.RadioItemIndicator>
    </Base.RadioItem>
  );
  if (tip === undefined) return item;
  return (
    <Tooltip label={tip} side="right">
      {item}
    </Tooltip>
  );
}

export interface MenuSubProps extends ItemCommon {
  /** The row that opens the submenu shows this label. */
  readonly label: ReactNode;
  readonly filter?: boolean;
  readonly filterLabel?: string;
}

/** A submenu. It opens after a short hover (intent), or at once with the arrow key. */
export function MenuSub({
  icon,
  leading,
  label,
  children,
  disabled,
  filter = false,
  filterLabel,
}: MenuSubProps) {
  const root = (
    <Base.SubmenuRoot>
      <Base.SubmenuTrigger className="ui-menu-item" disabled={disabled}>
        <Lead icon={icon} leading={leading} />
        <span className="ui-label">{label}</span>
        <span className="ui-menu-trail">
          <Icon name="chevron-right" size={12} />
        </span>
      </Base.SubmenuTrigger>
      <Base.Portal>
        <Base.Positioner
          className="ui-positioner"
          sideOffset={6}
          alignOffset={-4}
          collisionPadding={8}
        >
          <Base.Popup className="ui-menu ui-glass" data-weight="thick">
            <MenuBody filter={filter} filterLabel={filterLabel}>
              {children}
            </MenuBody>
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.SubmenuRoot>
  );
  return filter ? <FilterScope>{root}</FilterScope> : root;
}

export function MenuSeparator() {
  return <Base.Separator className="ui-menu-sep" />;
}

export interface MenuGroupProps {
  /** Only when the menu has more than seven items. */
  readonly label: string;
  readonly children: ReactNode;
}

export function MenuGroup({ label, children }: MenuGroupProps) {
  return (
    <Base.Group>
      <Base.GroupLabel className="ui-menu-label">{label}</Base.GroupLabel>
      {children}
    </Base.Group>
  );
}
