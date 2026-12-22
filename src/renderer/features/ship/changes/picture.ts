import type { DiffFile } from '../../../../shared/git';

/** One side of a changed picture: the file as it stands at a ref (`null`: the working tree). */
export interface PictureSide {
  readonly ref: string | null;
  readonly path: string;
}

/** Which sides there are to see. A picture that only moved is the same one twice. */
export function sidesOf(
  file: DiffFile,
  from: string | null,
  to: string | null,
): readonly PictureSide[] {
  const before = from === null ? null : { ref: from, path: file.oldPath ?? file.path };
  const after = { ref: to, path: file.path };
  if (file.status === 'deleted') return before === null ? [] : [before];
  if (file.status === 'modified' && before !== null) return [before, after];
  return [after];
}
