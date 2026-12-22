import { Tabs as Base } from '@base-ui/react/tabs';
import { createContext, type ReactNode, use } from 'react';
import { cx } from './cx';
import { Icon, type IconName } from './Icon';

export interface TabsProps<T extends string> {
  readonly value: T;
  readonly onValueChange: (value: T) => void;
  readonly children: ReactNode;
  readonly className?: string;
}

/** The tab that shows, for the glyph of each one. */
const Showing = createContext('');

/** Tabs switch what a surface shows. Compose with `TabList`, `Tab` and `TabPanel`. */
export function Tabs<T extends string>({
  value,
  onValueChange,
  children,
  className,
}: TabsProps<T>) {
  return (
    <Base.Root
      value={value}
      onValueChange={(next) => onValueChange(next as T)}
      className={cx('ui-tabs', className)}
    >
      <Showing value={value}>{children}</Showing>
    </Base.Root>
  );
}

export interface TabListProps {
  /** Names the set of tabs. */
  readonly label: string;
  readonly children: ReactNode;
  readonly className?: string;
}

export function TabList({ label, children, className }: TabListProps) {
  return (
    <Base.List aria-label={label} className={cx('ui-tablist', className)}>
      {children}
    </Base.List>
  );
}

export interface TabProps {
  readonly value: string;
  readonly icon?: IconName;
  /** A mark of its own before the label (a maker's), in place of a glyph. */
  readonly mark?: ReactNode;
  readonly children?: ReactNode;
  /** Required when the tab is only a glyph. */
  readonly label?: string;
  readonly disabled?: boolean;
}

/** 28 px. The active tab is cut out in `--fill-2`; nothing slides. */
export function Tab({ value, icon, mark, children, label, disabled }: TabProps) {
  const showing = use(Showing) === value;
  return (
    <Base.Tab value={value} disabled={disabled} aria-label={label} className="ui-tab">
      {icon !== undefined && <Icon name={icon} filled={showing} />}
      {mark}
      {children !== undefined && <span className="ui-label">{children}</span>}
    </Base.Tab>
  );
}

export interface TabPanelProps {
  readonly value: string;
  readonly children: ReactNode;
  /** Keep the panel mounted while another tab shows (it is hidden, not rendered away). */
  readonly keepMounted?: boolean;
  readonly className?: string;
}

export function TabPanel({ value, children, keepMounted, className }: TabPanelProps) {
  return (
    <Base.Panel value={value} keepMounted={keepMounted} className={cx('ui-tabpanel', className)}>
      {children}
    </Base.Panel>
  );
}
