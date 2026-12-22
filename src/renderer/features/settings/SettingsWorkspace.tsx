import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  groupHits,
  type PageId,
  resultLines,
  type SearchHit,
  search,
} from '../../../shared/settings-schema';
import { useLanguage, useStrings } from '../../lib/i18n';
import { useSettings } from '../../lib/settings';
import { useStore } from '../../lib/store';
import { IconButton, ScrollArea } from '../../ui';
import { ensureSettingsData } from './data/start';
import { closeSettings, openSettings, settingsDialog, showSettingsPage } from './dialog-store';
import { type ModelPage, rowContext, shownPages } from './model';
import { Navigation } from './Navigation';
import { PageView } from './PageView';
import { pageTools } from './page-tools';
import { rowDomId } from './RowView';
import { settingsModel } from './registry';
import { facts, liveVersion, pushEscapeLayer } from './runtime';
import { SearchResults } from './SearchResults';
import { buildSettingsIndex } from './search-now';
import { settingsStrings } from './strings';
import './settings.css';

/** Below this width of the dialog the navigation is a rail of glyphs (docs/design.md §5.9). */
const RAIL_BELOW = 820;

const EDITABLE = 'input, textarea, select, [contenteditable="true"], [data-recording]';
const FOCUSABLE =
  'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [role="switch"], [role="slider"], [tabindex]:not([tabindex="-1"])';

/** What a row is landed on with: a control, never a button that is only an icon. */
const LANDING = `:is(${FOCUSABLE}):not([data-icon-only])`;

/** Scrolls to a row, gives its control the focus and pulses it twice. */
function landOn(scope: HTMLElement, page: PageId, row: string): boolean {
  const element = scope.ownerDocument.getElementById(rowDomId(page, row));
  if (element === null || !scope.contains(element)) return false;
  element.scrollIntoView({ block: 'center' });
  // Never an icon of the row (an account's address, its menu): the focus would draw its tooltip.
  const control =
    element.querySelector<HTMLElement>(`.ui-settings-control :is(${LANDING})`) ??
    element.querySelector<HTMLElement>(LANDING);
  control?.focus({ preventScroll: true });
  element.removeAttribute('data-pulse');
  // Reading the box restarts the animation when the same row is asked for again.
  void element.offsetWidth;
  element.setAttribute('data-pulse', '');
  element.addEventListener('animationend', () => element.removeAttribute('data-pulse'), {
    once: true,
  });
  return true;
}

export interface SettingsWorkspaceProps {
  readonly searchField: RefObject<HTMLInputElement | null>;
}

/** Everything inside the dialog: the navigation with its search, and the page. */
export default function SettingsWorkspace({ searchField }: SettingsWorkspaceProps) {
  const s = useStrings(settingsStrings);
  const language = useLanguage();
  const settings = useSettings();
  const factValues = useStore(facts);
  const live = useStore(liveVersion);
  const state = useStore(settingsDialog);
  const root = useRef<HTMLDivElement>(null);
  const pageBody = useRef<HTMLDivElement>(null);
  const [rail, setRail] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  /** In the rail, the search opens over the page; this keeps it open while it is used. */
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => ensureSettingsData(), []);

  const context = useMemo(() => rowContext(settings, factValues), [settings, factValues]);
  const pages = useMemo(() => shownPages(settingsModel, context), [context]);
  const page: ModelPage | undefined =
    pages.find((candidate) => candidate.spec.id === state.page) ?? pages[0];

  const searching = query.trim() !== '';
  // Built only while something is searched: a setting that changes (a color dragged) does not
  // rebuild every page's index on each value. `live` is the version of the live entries.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `live` is the version of the live entries
  const index = useMemo(
    () => (searching ? buildSettingsIndex(settings, factValues) : null),
    [searching, settings, factValues, live],
  );
  const hits = useMemo(
    () => (index === null ? [] : search(index, query, language)),
    [index, query, language],
  );
  const groups = useMemo(() => groupHits(hits), [hits]);
  const ordered = useMemo(() => resultLines(groups), [groups]);
  const current = Math.min(active, Math.max(0, ordered.length - 1));

  // The navigation becomes a rail when the dialog is narrow.
  useLayoutEffect(() => {
    const element = root.current;
    if (element === null) return;
    const measure = (): void => setRail(element.getBoundingClientRect().width < RAIL_BELOW);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Search text is a layer: Escape clears it before the dialog closes.
  useEffect(() => {
    if (!searching) return;
    return pushEscapeLayer(() => {
      setQuery('');
      setActive(0);
    });
  }, [searching]);
  useEffect(() => {
    if (!rail || !searchOpen || searching) return;
    return pushEscapeLayer(() => setSearchOpen(false));
  }, [rail, searchOpen, searching]);

  // Landing on a row: the page may still be filling in (tools, accounts), so try for a moment.
  const pageId = page?.spec.id;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `jump` asks again for the same row
  useEffect(() => {
    if (state.row === null || pageId === undefined || pageId !== state.page) return;
    const scope = root.current;
    if (scope === null) return;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = (): void => {
      if (landOn(scope, pageId, state.row as string) || ++tries > 12) return;
      timer = setTimeout(attempt, 80);
    };
    attempt();
    return () => clearTimeout(timer);
  }, [state.jump, state.row, state.page, pageId]);

  // A new page starts at its top.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the page changes
  useLayoutEffect(() => {
    if (state.row === null) pageBody.current?.scrollTo({ top: 0 });
  }, [pageId]);

  const focusSearch = (): void => {
    setSearchOpen(true);
    searchField.current?.focus();
    searchField.current?.select();
  };

  const enterPage = (): void => {
    pageBody.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
  };

  const openHit = (hit: SearchHit | undefined): void => {
    if (hit === undefined) return;
    setQuery('');
    setActive(0);
    setSearchOpen(false);
    if (hit.entry.row === null) {
      openSettings(hit.entry.page);
      requestAnimationFrame(enterPage);
    } else {
      openSettings(hit.entry.page, hit.entry.row);
    }
  };

  const step = (offset: number): void => {
    if (page === undefined || pages.length === 0) return;
    const at = pages.findIndex((candidate) => candidate.spec.id === page.spec.id);
    const next = pages[(at + offset + pages.length) % pages.length];
    if (next !== undefined) showSettingsPage(next.spec.id);
  };

  // The dialog's own keys. They are read at the document, because the focus
  // can be on the dialog itself (a page changed under the control that had it);
  // a menu or a popover opened from a row keeps its keys to itself.
  const keys = useRef<(event: globalThis.KeyboardEvent) => void>(() => undefined);
  keys.current = (event) => {
    if (event.defaultPrevented) return;
    const target = event.target instanceof HTMLElement ? event.target : document.body;
    const own =
      target === document.body ||
      root.current?.contains(target) === true ||
      target.contains(root.current);
    if (!own) return;
    if (event.ctrlKey && !event.altKey && (event.key === 'PageDown' || event.key === 'PageUp')) {
      event.preventDefault();
      step(event.key === 'PageDown' ? 1 : -1);
      return;
    }
    const find =
      event.ctrlKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f';
    const slash = event.key === '/' && !event.ctrlKey && !event.altKey && !event.metaKey;
    if (find || (slash && !target.matches(EDITABLE))) {
      event.preventDefault();
      focusSearch();
      return;
    }
    // A letter typed anywhere outside a field searches: the field takes the focus before the
    // letter arrives, so it lands there by itself.
    const letter =
      event.key.length === 1 &&
      event.key !== ' ' &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey;
    if (letter && !target.matches(EDITABLE)) {
      setSearchOpen(true);
      searchField.current?.focus();
    }
  };
  useEffect(() => {
    const listener = (event: globalThis.KeyboardEvent): void => keys.current(event);
    // The dialog opens with the focus on itself: its first arrow goes to the page that shows. It
    // is read on its way down, because the kit's dialog lets no arrow out to the document.
    const firstArrow = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      if (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
      const inside = root.current;
      if (inside === null || !(event.target instanceof Element)) return;
      if (event.target === inside || !event.target.contains(inside)) return;
      event.preventDefault();
      inside.querySelector<HTMLElement>('.settings-nav-list [aria-current="page"]')?.focus();
    };
    document.addEventListener('keydown', listener);
    document.addEventListener('keydown', firstArrow, true);
    return () => {
      document.removeEventListener('keydown', listener);
      document.removeEventListener('keydown', firstArrow, true);
    };
  }, []);

  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!searching) {
        // With nothing typed, Down leaves the field for the list of pages.
        if (event.key === 'ArrowDown') {
          root.current?.querySelector<HTMLElement>('.settings-nav-list button')?.focus();
        }
        return;
      }
      const last = ordered.length - 1;
      setActive(
        event.key === 'ArrowDown'
          ? current >= last
            ? 0
            : current + 1
          : current <= 0
            ? last
            : current - 1,
      );
    } else if (event.key === 'Enter' && searching) {
      event.preventDefault();
      openHit(ordered[current]);
    }
  };

  const Tools = page === undefined ? undefined : pageTools[page.spec.id];
  const expanded = !rail || searchOpen || searching;

  return (
    <div
      ref={root}
      className="settings"
      data-rail={rail ? '' : undefined}
      data-expanded={rail && expanded ? '' : undefined}
    >
      <Navigation
        pages={pages}
        current={page?.spec.id ?? null}
        rail={rail && !expanded}
        searchField={searchField}
        query={query}
        onQuery={(next) => {
          setQuery(next);
          setActive(0);
        }}
        onSearchKey={onSearchKey}
        onSearchBlur={() => {
          if (!searching) setSearchOpen(false);
        }}
        onOpenSearch={focusSearch}
        onPick={(id) => {
          showSettingsPage(id);
          setSearchOpen(false);
        }}
        onEnter={enterPage}
      >
        {searching ? (
          <SearchResults
            groups={groups}
            active={ordered[current]}
            onHover={(hit) => setActive(ordered.indexOf(hit))}
            onOpen={openHit}
          />
        ) : null}
      </Navigation>

      <section className="settings-page" aria-labelledby="settings-page-title">
        <header className="settings-page-head">
          <h2 id="settings-page-title" className="settings-page-title">
            {page?.spec.label(language) ?? s.title}
          </h2>
          {Tools !== undefined && (
            <div className="settings-page-tools">
              <Tools />
            </div>
          )}
        </header>
        <IconButton
          className="settings-close"
          label={s.close}
          icon="x"
          keys="Esc"
          onClick={() => closeSettings()}
        />
        {/* Faded at an edge it scrolls past: no sliver of a control is cut under the title. */}
        <ScrollArea className="settings-page-scroll" viewportRef={pageBody} fade>
          {page !== undefined && <PageView key={page.spec.id} page={page} context={context} />}
        </ScrollArea>
      </section>
    </div>
  );
}
