import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import type { DiffFile } from '../../../../shared/git';
import { Checkbox, Icon, Input } from '../../../ui';
import type { ShipWords } from '../strings';
import { statusGlyph, statusWord } from './glyphs';
import { type TreeRow, treeRows } from './tree';

/** More rows than this are not drawn; the filter finds the rest. */
const MAX_ROWS = 1500;

export interface FileListProps {
  /** The changed files that pass the filter. */
  readonly files: readonly DiffFile[];
  /** Every changed file, to say how many there are. */
  readonly total: number;
  readonly filter: string;
  readonly onFilter: (value: string) => void;
  /** The file the diff is showing at its top. */
  readonly current: string | null;
  readonly viewed: ReadonlySet<string>;
  readonly words: ShipWords;
  readonly onPick: (path: string) => void;
  readonly onViewed: (path: string, viewed: boolean) => void;
}

/**
 * The changed files: a folder tree with what each file gained and lost, a
 * filter, and a mark for what was already looked at. Arrows move, Enter
 * shows the file, Left and Right close and open a folder.
 */
export function FileList({
  files,
  total,
  filter,
  onFilter,
  current,
  viewed,
  words: s,
  onPick,
  onViewed,
}: FileListProps) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => treeRows(files, closed).slice(0, MAX_ROWS), [files, closed]);
  const at = Math.min(active, Math.max(0, rows.length - 1));

  // The list follows the diff: the file being read is the one marked here.
  useEffect(() => {
    if (current === null) return;
    const element = list.current?.querySelector<HTMLElement>('[data-current]');
    element?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const toggle = (path: string): void => {
    setClosed((previous) => {
      const next = new Set(previous);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const act = (row: TreeRow): void => {
    if (row.kind === 'folder') toggle(row.path);
    else onPick(row.path);
  };

  const focusRow = (index: number): void => {
    setActive(index);
    list.current?.querySelector<HTMLElement>(`[data-index="${index}"]`)?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const row = rows[at];
    if (row === undefined) return;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        focusRow(Math.min(rows.length - 1, at + 1));
        break;
      case 'ArrowUp':
        event.preventDefault();
        focusRow(Math.max(0, at - 1));
        break;
      case 'Home':
        event.preventDefault();
        focusRow(0);
        break;
      case 'End':
        event.preventDefault();
        focusRow(rows.length - 1);
        break;
      case 'ArrowLeft':
        if (row.kind === 'folder' && row.open) {
          event.preventDefault();
          toggle(row.path);
        }
        break;
      case 'ArrowRight':
        if (row.kind === 'folder' && !row.open) {
          event.preventDefault();
          toggle(row.path);
        }
        break;
      default:
        break;
    }
  };

  return (
    <div className="ship-files" data-ship="files">
      <Input
        size={28}
        icon="search"
        fieldClassName="ship-files-filter"
        aria-label={s.filterFiles}
        placeholder={s.filterFiles}
        value={filter}
        onChange={(event) => onFilter(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && rows.length > 0) {
            event.preventDefault();
            focusRow(0);
          } else if (event.key === 'Escape' && filter !== '') {
            event.preventDefault();
            event.stopPropagation();
            onFilter('');
          }
        }}
      />
      {rows.length === 0 ? (
        <p className="ship-files-none">{total === 0 ? '' : s.noMatches}</p>
      ) : (
        <div
          ref={list}
          className="ship-tree"
          role="tree"
          aria-label={s.files}
          onKeyDown={onKeyDown}
        >
          {rows.map((row, index) => {
            const file = row.file;
            const glyph = file === null ? null : statusGlyph(file.status);
            const isCurrent = row.kind === 'file' && row.path === current;
            return (
              <div
                key={`${row.kind}:${row.path}`}
                className="ship-tree-row"
                data-current={isCurrent ? '' : undefined}
                data-viewed={row.kind === 'file' && viewed.has(row.path) ? '' : undefined}
              >
                <button
                  type="button"
                  role="treeitem"
                  className="ship-tree-item"
                  data-index={index}
                  aria-level={row.depth + 1}
                  aria-selected={isCurrent}
                  aria-expanded={row.kind === 'folder' ? row.open : undefined}
                  tabIndex={index === at ? 0 : -1}
                  style={{
                    paddingInlineStart: `calc(var(--space-8) + ${row.depth} * var(--space-12))`,
                  }}
                  title={file === null ? row.path : `${file.path} · ${statusWord(file.status, s)}`}
                  onFocus={() => setActive(index)}
                  onClick={() => act(row)}
                >
                  {row.kind === 'folder' ? (
                    <Icon name={row.open ? 'chevron-down' : 'chevron-right'} size={12} />
                  ) : (
                    <span className="ship-glyph" data-kind={glyph?.kind} aria-hidden>
                      {glyph?.letter}
                    </span>
                  )}
                  <span className="ship-tree-name">{row.name}</span>
                  {file !== null && (file.added !== null || file.removed !== null) && (
                    <span className="ship-counts">
                      <span className="ship-plus">+{file.added ?? 0}</span>
                      <span className="ship-minus">−{file.removed ?? 0}</span>
                    </span>
                  )}
                  {row.kind === 'folder' && !row.open && (
                    <span className="ship-count">{row.count}</span>
                  )}
                </button>
                {row.kind === 'file' && (
                  <Checkbox
                    checked={viewed.has(row.path)}
                    onCheckedChange={(checked) => onViewed(row.path, checked)}
                    label={`${s.viewed}: ${row.path}`}
                    className="ship-tree-check"
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
