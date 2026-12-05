import { type KeyboardEvent, type RefObject, useEffect, useId, useRef, useState } from 'react';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Anchored } from '../../../ui/Anchored';
import { Icon } from '../../../ui/Icon';
import { Input } from '../../../ui/Input';
import {
  chosenDestination,
  type Destination,
  destinationOf,
  moveHighlight,
  type Suggestion,
  shownAddress,
  suggestionsOf,
} from './address';
import { browserTabStrings } from './strings';

/** How long typing rests before the visited pages are asked for. */
const ASK_AFTER_MS = 120;
/** Visited pages listed under the field. */
const PAGES = 6;

export interface AddressFieldProps {
  /** The address of the page (or the one the tab remembers); '' when there is none. */
  readonly url: string;
  /** The search engine plain words go to. */
  readonly engineId: string;
  /** What the list is placed under and as wide as: the tab's tool row. */
  readonly anchor: RefObject<Element | null>;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onGo: (destination: Destination) => void;
  /** The list opened or closed: it lies over the page. */
  readonly onListChange: (open: boolean) => void;
}

function keepFocus(event: { preventDefault(): void }): void {
  event.preventDefault();
}

/**
 * The address field: the page's address without its scheme at rest, whole
 * and selected once it has the focus. Enter goes to an address or searches
 * for the words; while typing, a list completes from the pages visited
 * before. The field keeps the caret and the keyboard throughout.
 */
export function AddressField({
  url,
  engineId,
  anchor,
  inputRef,
  onGo,
  onListChange,
}: AddressFieldProps) {
  const s = useStrings(browserTabStrings);
  const listId = useId();
  /** What was typed; null while the field shows the page's own address. */
  const [draft, setDraft] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [rows, setRows] = useState<readonly Suggestion[]>([]);
  const [highlighted, setHighlighted] = useState(-1);
  /** Escape closed the list; typing brings it back. */
  const [dismissed, setDismissed] = useState(false);
  const asking = useRef(0);
  const selectOnRelease = useRef(false);
  const isFocused = useRef(false);

  const open = focused && draft !== null && !dismissed && rows.length > 0;
  const value = draft ?? (focused ? url : shownAddress(url));

  // The page went somewhere else: the field follows, unless it is being typed in.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `url` is the signal
  useEffect(() => {
    if (!isFocused.current) setDraft(null);
  }, [url]);

  // With the focus, the whole address is selected: typing replaces it.
  useEffect(() => {
    if (focused && draft === null) inputRef.current?.select();
  }, [focused, draft, inputRef]);

  // The visited pages that match, a moment after the typing rests. A newer question replaces an older answer.
  useEffect(() => {
    const typed = draft?.trim() ?? '';
    const turn = ++asking.current;
    if (!focused || typed === '') {
      setRows([]);
      return;
    }
    const timer = setTimeout(() => {
      void host
        .call('dock.history', { query: typed, limit: PAGES })
        .catch(() => [])
        .then((entries) => {
          if (asking.current !== turn) return;
          setRows(suggestionsOf(typed, entries, PAGES));
          setHighlighted(-1);
        });
    }, ASK_AFTER_MS);
    return () => clearTimeout(timer);
  }, [draft, focused]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: tells the owner only when it changes
  useEffect(() => {
    onListChange(open);
  }, [open]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the field goes away
  useEffect(() => () => onListChange(false), []);

  const go = (destination: Destination | null): void => {
    if (destination === null) return;
    setDraft(null);
    setRows([]);
    setDismissed(false);
    inputRef.current?.blur();
    onGo(destination);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        if (!open) return;
        event.preventDefault();
        setHighlighted(moveHighlight(highlighted, rows.length, event.key));
        return;
      case 'Enter':
        event.preventDefault();
        go(
          open
            ? chosenDestination(value, rows, highlighted, engineId)
            : destinationOf(draft ?? url, engineId),
        );
        return;
      case 'Escape':
        if (open) {
          // First the list goes; the next Escape brings the address back.
          event.preventDefault();
          event.stopPropagation();
          setDismissed(true);
        } else if (draft !== null) {
          event.preventDefault();
          event.stopPropagation();
          setDraft(null);
        }
        return;
    }
  };

  return (
    <>
      <Input
        ref={inputRef}
        size={28}
        fieldClassName="db-address"
        role="combobox"
        aria-label={s.address}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && highlighted >= 0 ? `${listId}-${highlighted}` : undefined}
        placeholder={s.addressPlaceholder}
        inputMode="url"
        value={value}
        onChange={(event) => {
          setDraft(event.target.value);
          setDismissed(false);
        }}
        onMouseDown={() => {
          // A press that brings the focus selects the whole address once it is released.
          if (!isFocused.current) selectOnRelease.current = true;
        }}
        onFocus={() => {
          isFocused.current = true;
          setFocused(true);
        }}
        onBlur={() => {
          isFocused.current = false;
          selectOnRelease.current = false;
          setFocused(false);
          setDismissed(false);
        }}
        onMouseUp={(event) => {
          if (!selectOnRelease.current) return;
          selectOnRelease.current = false;
          // Unless the same press dragged over a part of it.
          const input = event.currentTarget;
          if (input.selectionStart === input.selectionEnd) input.select();
        }}
        onKeyDown={onKeyDown}
      />
      <Anchored
        open={open}
        anchor={anchor}
        side="bottom"
        align="center"
        onClose={() => setDismissed(true)}
        className="db-suggest"
      >
        <div id={listId} role="listbox" aria-label={s.suggestions} className="ui-menu-list">
          {rows.map((row, index) => (
            // biome-ignore lint/a11y/useKeyWithClickEvents: the field holds the keyboard and takes the highlighted row with Enter
            <div
              key={row.kind === 'page' ? row.url : 'search'}
              id={`${listId}-${index}`}
              role="option"
              tabIndex={-1}
              aria-selected={index === highlighted}
              className="ui-menu-item"
              data-highlighted={index === highlighted ? '' : undefined}
              onMouseDown={keepFocus}
              onMouseMove={index === highlighted ? undefined : () => setHighlighted(index)}
              onClick={() => go(chosenDestination(value, rows, index, engineId))}
            >
              {row.kind === 'page' ? (
                <>
                  <Icon name="globe" />
                  <span className="db-suggest-title">
                    {row.title.trim() === '' ? shownAddress(row.url) : row.title}
                  </span>
                  {row.title.trim() !== '' && (
                    <span className="db-suggest-url">{shownAddress(row.url)}</span>
                  )}
                </>
              ) : (
                <>
                  <Icon name="search" />
                  <span className="db-suggest-title">{s.searchFor(row.query)}</span>
                </>
              )}
            </div>
          ))}
        </div>
      </Anchored>
    </>
  );
}
