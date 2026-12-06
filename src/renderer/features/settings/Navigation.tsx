import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'react';
import { GROUP_LABELS, type PageId } from '../../../shared/settings-schema';
import { useLanguage, useStrings } from '../../lib/i18n';
import { Icon, type IconName, Input, ScrollArea, Tooltip } from '../../ui';
import type { ModelPage } from './model';
import { settingsStrings } from './strings';

export interface NavigationProps {
  readonly pages: readonly ModelPage[];
  readonly current: PageId | null;
  /** A column of glyphs instead of names (a narrow dialog). */
  readonly rail: boolean;
  readonly searchField: RefObject<HTMLInputElement | null>;
  readonly query: string;
  readonly onQuery: (query: string) => void;
  readonly onSearchKey: (event: KeyboardEvent<HTMLInputElement>) => void;
  readonly onSearchBlur: () => void;
  /** A click on the rail's search glyph: the navigation opens with the field focused. */
  readonly onOpenSearch: () => void;
  readonly onPick: (page: PageId) => void;
  /** Enter or Right on a page: the focus moves into the page. */
  readonly onEnter: () => void;
  /** The search results; while present they replace the list of pages. */
  readonly children: ReactNode;
}

/** The left column: the search on top, then the pages in their groups. */
export function Navigation({
  pages,
  current,
  rail,
  searchField,
  query,
  onQuery,
  onSearchKey,
  onSearchBlur,
  onOpenSearch,
  onPick,
  onEnter,
  children,
}: NavigationProps) {
  const s = useStrings(settingsStrings);
  const language = useLanguage();

  // The dialog opens with the focus on the search field. In the rail that focus alone would
  // raise the field's tooltip over the page's heading: it waits for the person's first move.
  const [met, setMet] = useState(false);
  useEffect(() => {
    if (met) return;
    const meet = (): void => setMet(true);
    window.addEventListener('pointermove', meet);
    window.addEventListener('keydown', meet);
    return () => {
      window.removeEventListener('pointermove', meet);
      window.removeEventListener('keydown', meet);
    };
  }, [met]);

  // A short dialog scrolls the list: the chosen page is brought into view when the dialog
  // opens, when the page changes and when the list comes back, at the nearest edge and at once.
  const list = useRef<HTMLDivElement>(null);
  const listed = children === null || children === undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the chosen page or the list's shape changes
  useEffect(() => {
    if (!listed) return;
    list.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }, [current, rail, listed]);

  const onListKey = (event: KeyboardEvent<HTMLElement>): void => {
    const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>('button[data-page]')];
    const at = buttons.indexOf(event.target as HTMLElement);
    if (at === -1) return;
    const key = event.key;
    if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End') {
      event.preventDefault();
      if (key === 'ArrowUp' && at === 0) {
        searchField.current?.focus();
        return;
      }
      const next =
        key === 'Home'
          ? buttons[0]
          : key === 'End'
            ? buttons.at(-1)
            : buttons[at + (key === 'ArrowDown' ? 1 : -1)];
      next?.focus();
      // The page follows the focus, as tabs do.
      const page = next?.dataset.page as PageId | undefined;
      if (page !== undefined) onPick(page);
    } else if (key === 'ArrowRight' || key === 'Enter') {
      event.preventDefault();
      const page = buttons[at]?.dataset.page as PageId | undefined;
      if (page !== undefined) onPick(page);
      // The page may have just changed: enter it once it is drawn.
      requestAnimationFrame(onEnter);
    }
  };

  let group: string | null = null;
  const items: ReactNode[] = [];
  for (const page of pages) {
    const { spec } = page;
    if (spec.group !== group) {
      const heading = GROUP_LABELS[spec.group];
      if (group !== null) {
        items.push(
          heading !== undefined && !rail ? (
            <div key={`group-${spec.group}`} className="settings-nav-group">
              {heading(language)}
            </div>
          ) : (
            <div key={`gap-${spec.group}`} className="settings-nav-gap" aria-hidden="true" />
          ),
        );
      }
      group = spec.group;
    }
    const name = spec.label(language);
    const button = (
      <button
        key={spec.id}
        type="button"
        className="settings-nav-item"
        data-page={spec.id}
        aria-current={spec.id === current ? 'page' : undefined}
        aria-label={rail ? name : undefined}
        tabIndex={spec.id === current || (current === null && items.length === 0) ? 0 : -1}
        onClick={() => onPick(spec.id)}
      >
        <Icon name={spec.icon as IconName} />
        {!rail && <span className="settings-nav-name">{name}</span>}
      </button>
    );
    // The same element in both shapes: a page keeps the focus while the navigation opens and closes.
    items.push(
      <Tooltip key={spec.id} label={name} side="right" disabled={!rail}>
        {button}
      </Tooltip>,
    );
  }

  return (
    <nav className="settings-nav" aria-label={s.pages} data-rail={rail ? '' : undefined}>
      {/* In the rail the field is its glyph: the same field, so opening it moves no focus. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a click anywhere on the glyph opens the field inside it */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: the field itself takes the keys */}
      <div className="settings-nav-search" onClick={rail ? onOpenSearch : undefined}>
        <Tooltip label={s.search} side="right" disabled={!rail || !met}>
          <Input
            ref={searchField}
            size={28}
            icon="search"
            type="search"
            role="combobox"
            fieldClassName="settings-search"
            aria-expanded={children !== null}
            aria-controls="settings-results"
            aria-label={s.search}
            placeholder={s.search}
            value={query}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => onQuery(event.target.value)}
            onKeyDown={onSearchKey}
            onBlur={onSearchBlur}
          />
        </Tooltip>
      </div>
      <ScrollArea className="settings-nav-scroll" fade>
        {children ?? (
          // biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move between the pages
          <div ref={list} className="settings-nav-list" onKeyDown={onListKey}>
            {items}
          </div>
        )}
      </ScrollArea>
    </nav>
  );
}
