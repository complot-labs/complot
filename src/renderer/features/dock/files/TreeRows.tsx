import { type CSSProperties, memo, type RefObject } from 'react';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { Icon } from '../../../ui/Icon';
import { IconButton } from '../../../ui/IconButton';
import { Menu } from '../../../ui/Menu';
import { EntryMenu, type TreeActions } from './EntryMenu';
import { lookOf } from './icons';
import { NameField } from './NameField';
import { filesStrings } from './strings';
import { type DraftRow, type EntryRow, MARK_LETTERS, type Mark, type NoteRow } from './tree';

/** The id of the row at a place in the list: what the tree names as its active descendant. */
export const rowDomId = (index: number): string => `df-row-${index}`;

/** The id of the line that says why a name was refused: there is one field at a time. */
const REFUSED_ID = 'df-refused';

const indent = (depth: number): CSSProperties => ({ '--df-depth': depth }) as CSSProperties;

export interface EntryRowViewProps {
  readonly row: EntryRow;
  readonly index: number;
  readonly selected: boolean;
  /** What git says of the file, or null. */
  readonly mark: Mark | null;
  /** A folder that holds changes. */
  readonly dot: boolean;
  /** The glyph that opens the row's menu is there: under the pointer, on the selected row, or while open. */
  readonly tools: boolean;
  readonly menuOpen: boolean;
  readonly renaming: boolean;
  /** The name typed in its field was refused: the field is marked, the reason is the row under it. */
  readonly refused: boolean;
  readonly actions: TreeActions;
  /** The tree itself: where the focus goes back to when the row's menu closes. */
  readonly tree: RefObject<HTMLElement | null>;
  readonly onMenu: (key: string, open: boolean) => void;
  readonly onRename: (row: EntryRow, name: string) => boolean;
  readonly onEdit: () => void;
  readonly onCancel: () => void;
}

/** One file or folder. Presses are heard by the tree, which reads the row from `data-row`. */
export const EntryRowView = memo(function EntryRowView({
  row,
  index,
  selected,
  mark,
  dot,
  tools,
  menuOpen,
  renaming,
  refused,
  actions,
  tree,
  onMenu,
  onRename,
  onEdit,
  onCancel,
}: EntryRowViewProps) {
  const s = useStrings(filesStrings);
  const { entry } = row;
  const look = row.folder ? null : lookOf(entry.name, entry.ignored);
  const markNames: Readonly<Record<Mark, string>> = {
    modified: s.markModified,
    added: s.markAdded,
    untracked: s.markUntracked,
    deleted: s.markDeleted,
    renamed: s.markRenamed,
    conflicted: s.markConflicted,
  };
  return (
    // biome-ignore lint/a11y/useFocusableInteractive: the tree keeps the focus and names this row as its active descendant
    <div
      id={rowDomId(index)}
      role="treeitem"
      className="ui-row df-row"
      data-interactive=""
      data-row={row.key}
      data-ignored={entry.ignored ? '' : undefined}
      data-mark={mark ?? undefined}
      data-menu={menuOpen ? '' : undefined}
      aria-level={row.depth + 1}
      aria-selected={selected}
      aria-expanded={row.folder ? row.open : undefined}
      aria-busy={row.loading || undefined}
      style={indent(row.depth)}
    >
      <span className="df-fold">
        {row.folder && <Icon name={row.open ? 'chevron-down' : 'chevron-right'} size={12} />}
      </span>
      <span className="ui-row-lead" data-hue={look?.hue ?? undefined}>
        <Icon name={look === null ? (row.open ? 'folder-open' : 'folder') : look.glyph} />
      </span>
      {renaming ? (
        <NameField
          initial={entry.name}
          label={s.newNameFor(entry.name)}
          refusedBy={refused ? REFUSED_ID : null}
          onCommit={(name) => onRename(row, name)}
          onEdit={onEdit}
          onCancel={onCancel}
        />
      ) : (
        // What changed is said right after the name it is about, not at the other end of the panel.
        <span className="ui-row-title df-name">
          <span className="df-name-text">{entry.name}</span>
          {mark !== null ? (
            <span className="df-mark" role="img" aria-label={markNames[mark]}>
              {MARK_LETTERS[mark]}
            </span>
          ) : (
            dot && <span className="df-dot" role="img" aria-label={s.holdsChanges} />
          )}
        </span>
      )}
      {!renaming && (
        <span className="df-end">
          {tools && (
            <Menu
              align="end"
              open={menuOpen}
              onOpenChange={(open) => onMenu(row.key, open)}
              finalFocus={tree}
              trigger={
                <IconButton
                  label={s.actionsFor(entry.name)}
                  icon="ellipsis"
                  size={24}
                  tabIndex={-1}
                  className="df-more"
                />
              }
            >
              <EntryMenu row={row} actions={actions} />
            </Menu>
          )}
        </span>
      )}
    </div>
  );
});

export interface DraftRowViewProps {
  readonly row: DraftRow;
  /** The name typed was refused: the field is marked, the reason is the row under it. */
  readonly refused: boolean;
  readonly onCommit: (name: string) => boolean;
  readonly onEdit: () => void;
  readonly onCancel: () => void;
}

/** A new file or folder while it is being named. */
export function DraftRowView({ row, refused, onCommit, onEdit, onCancel }: DraftRowViewProps) {
  const s = useStrings(filesStrings);
  return (
    <div className="ui-row df-row df-draft" style={indent(row.depth)}>
      <span className="df-fold" />
      <span className="ui-row-lead">
        <Icon name={row.kind === 'dir' ? 'folder' : 'file'} />
      </span>
      <NameField
        initial=""
        label={row.kind === 'dir' ? s.folderName : s.fileName}
        refusedBy={refused ? REFUSED_ID : null}
        onCommit={onCommit}
        onEdit={onEdit}
        onCancel={onCancel}
      />
    </div>
  );
}

export interface NoteRowViewProps {
  readonly row: NoteRow;
  readonly onRetry: (folder: string) => void;
}

/**
 * One quiet line inside a folder: it is empty, it holds more than is shown, or it could not be
 * read. Or, under a name being typed, why that name was refused.
 */
export const NoteRowView = memo(function NoteRowView({ row, onRetry }: NoteRowViewProps) {
  const s = useStrings(filesStrings);
  if (row.note === 'refused') {
    return (
      <div
        id={REFUSED_ID}
        className="df-note"
        data-note={row.note}
        role="alert"
        style={indent(row.depth)}
      >
        <span className="df-note-text">{row.message}</span>
      </div>
    );
  }
  return (
    <div className="df-note" data-note={row.note} style={indent(row.depth)}>
      <span className="df-note-text">
        {row.note === 'empty'
          ? s.empty
          : row.note === 'truncated'
            ? s.truncated
            : s.listFailed(row.message ?? '')}
      </span>
      {row.note === 'error' && (
        <Button size={24} tabIndex={-1} onClick={() => onRetry(row.folder)}>
          {s.retry}
        </Button>
      )}
    </div>
  );
});
