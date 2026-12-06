import { Fragment, type ReactNode, useEffect, useRef } from 'react';
import {
  pageOf,
  type Range,
  type SearchGroup,
  type SearchHit,
} from '../../../shared/settings-schema';
import { useLanguage, useStrings } from '../../lib/i18n';
import { Keycap } from '../../ui';
import { settingsStrings } from './strings';

/** A text with its matched characters emphasized. */
export function Marked({
  text,
  ranges,
}: {
  readonly text: string;
  readonly ranges: readonly Range[];
}) {
  const parts: ReactNode[] = [];
  let at = 0;
  for (const [start, end] of ranges) {
    if (start > at) parts.push(<Fragment key={`t${at}`}>{text.slice(at, start)}</Fragment>);
    parts.push(
      <mark key={`m${start}`} className="settings-mark">
        {text.slice(start, end)}
      </mark>,
    );
    at = end;
  }
  if (at < text.length) parts.push(<Fragment key={`t${at}`}>{text.slice(at)}</Fragment>);
  return <>{parts}</>;
}

export interface SearchResultsProps {
  readonly groups: readonly SearchGroup[];
  /** The preselected line: Enter opens it. */
  readonly active: SearchHit | undefined;
  readonly onHover: (hit: SearchHit) => void;
  readonly onOpen: (hit: SearchHit) => void;
}

/** What the search found, grouped by page: one line per result. They replace the navigation. */
export function SearchResults({ groups, active, onHover, onOpen }: SearchResultsProps) {
  const s = useStrings(settingsStrings);
  const language = useLanguage();
  const list = useRef<HTMLDivElement>(null);

  // The preselected line stays in view while the arrows move it.
  const activeKey = active?.entry.key;
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the preselected line changes
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [activeKey]);

  if (groups.length === 0) {
    return (
      <div id="settings-results" className="settings-results-empty" role="status">
        {s.noResults}
      </div>
    );
  }
  const line = (hit: SearchHit, head: boolean) => (
    <ResultLine
      key={hit.entry.key}
      hit={hit}
      head={head}
      active={hit === active}
      onHover={onHover}
      onOpen={onOpen}
    />
  );
  return (
    <div
      id="settings-results"
      ref={list}
      className="settings-results"
      role="listbox"
      aria-label={s.searchResults}
    >
      {groups.map((group) => (
        // biome-ignore lint/a11y/useSemanticElements: a listbox group, not a fieldset
        <div
          key={group.page}
          role="group"
          aria-label={pageOf(group.page).label(language)}
          className="settings-results-group"
        >
          {/* A page that matched heads its group itself: its name is written once. */}
          {group.head === null ? (
            <div className="settings-nav-group" aria-hidden="true">
              {pageOf(group.page).label(language)}
            </div>
          ) : (
            line(group.head, true)
          )}
          {group.hits.map((hit) => line(hit, false))}
        </div>
      ))}
    </div>
  );
}

interface ResultLineProps {
  readonly hit: SearchHit;
  /** The page itself, standing where its name would label the group. */
  readonly head: boolean;
  readonly active: boolean;
  readonly onHover: (hit: SearchHit) => void;
  readonly onOpen: (hit: SearchHit) => void;
}

function ResultLine({ hit, head, active, onHover, onOpen }: ResultLineProps) {
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the search field holds the focus and carries the keys
    <div
      role="option"
      tabIndex={-1}
      aria-selected={active}
      className="settings-result"
      data-head={head ? '' : undefined}
      onPointerMove={() => {
        if (!active) onHover(hit);
      }}
      // Keeps the focus in the search field, so typing goes on.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onOpen(hit)}
    >
      <span className="settings-result-text">
        <span className="settings-result-title">
          <Marked text={hit.title} ranges={hit.ranges} />
        </span>
        {hit.via !== null && (hit.entry.keys ?? '') === '' && (
          <span className="settings-result-via">
            <Marked text={hit.via.text} ranges={hit.via.ranges} />
          </span>
        )}
      </span>
      {hit.entry.keys !== undefined && hit.entry.keys !== '' && <Keycap keys={hit.entry.keys} />}
    </div>
  );
}
