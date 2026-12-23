import type { FileEntry } from '../../../../shared/files';
import { useStrings } from '../../../lib/i18n';
import { MenuItem, MenuSeparator } from '../../../ui/Menu';
import { filesStrings } from './strings';
import type { EntryRow } from './tree';

/** Everything the tree does to an entry. The same set stands behind the menus and the keys. */
export interface TreeActions {
  /** Opens a file in a viewer tab, to keep. */
  readonly open: (entry: FileEntry) => void;
  readonly openInEditor: (path: string, name: string) => void;
  readonly reveal: (path: string, name: string) => void;
  readonly copyPath: (path: string) => void;
  readonly copyRelativePath: (path: string) => void;
  readonly rename: (key: string) => void;
  readonly trash: (row: EntryRow) => void;
  /** Starts naming a new file or folder inside a folder (by key; the root is the empty key). */
  readonly create: (folder: string, kind: 'file' | 'dir') => void;
  readonly mention: (entry: FileEntry) => void;
  /** Whether a message is being written that a mention can go to. */
  readonly canMention: () => boolean;
  /** What that is called: a message, or the terminal with the keys beside a project's own panel. */
  readonly mentionWords: () => string;
}

/** The menu of a file or a folder: from the secondary button, the row's own glyph, or the menu key. */
export function EntryMenu({
  row,
  actions,
}: {
  readonly row: EntryRow;
  readonly actions: TreeActions;
}) {
  const s = useStrings(filesStrings);
  const { entry } = row;
  return (
    <>
      {row.folder ? (
        <>
          <MenuItem icon="file-plus" onSelect={() => actions.create(row.key, 'file')}>
            {s.newFile}
          </MenuItem>
          <MenuItem icon="folder-plus" onSelect={() => actions.create(row.key, 'dir')}>
            {s.newFolder}
          </MenuItem>
          <MenuSeparator />
        </>
      ) : (
        <MenuItem icon="file-text" keys="Enter" onSelect={() => actions.open(entry)}>
          {s.open}
        </MenuItem>
      )}
      <MenuItem icon="external-link" onSelect={() => actions.openInEditor(entry.path, entry.name)}>
        {s.openInEditor}
      </MenuItem>
      <MenuItem icon="folder-open" onSelect={() => actions.reveal(entry.path, entry.name)}>
        {s.reveal}
      </MenuItem>
      {actions.canMention() && (
        <>
          <MenuSeparator />
          <MenuItem icon="at-sign" onSelect={() => actions.mention(entry)}>
            {actions.mentionWords()}
          </MenuItem>
        </>
      )}
      <MenuSeparator />
      <MenuItem icon="copy" onSelect={() => actions.copyPath(entry.path)}>
        {s.copyPath}
      </MenuItem>
      <MenuItem icon="copy" onSelect={() => actions.copyRelativePath(entry.path)}>
        {s.copyRelativePath}
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon="pencil" keys="F2" onSelect={() => actions.rename(row.key)}>
        {s.rename}
      </MenuItem>
      <MenuItem icon="trash" keys="Delete" tone="danger" onSelect={() => actions.trash(row)}>
        {s.trash}
      </MenuItem>
    </>
  );
}

/** The menu of the tree's own folder: from the secondary button on the empty part of the list. */
export function RootMenu({
  path,
  name,
  actions,
}: {
  readonly path: string;
  readonly name: string;
  readonly actions: TreeActions;
}) {
  const s = useStrings(filesStrings);
  return (
    <>
      <MenuItem icon="file-plus" onSelect={() => actions.create('', 'file')}>
        {s.newFile}
      </MenuItem>
      <MenuItem icon="folder-plus" onSelect={() => actions.create('', 'dir')}>
        {s.newFolder}
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon="folder-open" onSelect={() => actions.reveal(path, name)}>
        {s.reveal}
      </MenuItem>
      <MenuItem icon="copy" onSelect={() => actions.copyPath(path)}>
        {s.copyPath}
      </MenuItem>
    </>
  );
}
