import type { ChangeKind, FileStatus } from '../../../../shared/git';
import type { ShipWords } from '../strings';

/** The one-letter mark of a file's change, and the color family it takes. */
export interface StatusGlyph {
  readonly letter: string;
  readonly kind: 'add' | 'del' | 'mod' | 'move' | 'bad';
}

export function statusGlyph(status: FileStatus | ChangeKind): StatusGlyph {
  switch (status) {
    // A new file reads the same wherever it is listed, tracked yet or not.
    case 'added':
    case 'untracked':
      return { letter: 'A', kind: 'add' };
    case 'deleted':
      return { letter: 'D', kind: 'del' };
    case 'renamed':
      return { letter: 'R', kind: 'move' };
    case 'copied':
      return { letter: 'C', kind: 'move' };
    case 'conflicted':
      return { letter: '!', kind: 'bad' };
    case 'typeChanged':
      return { letter: 'T', kind: 'mod' };
    default:
      return { letter: 'M', kind: 'mod' };
  }
}

export function statusWord(status: FileStatus, s: ShipWords): string {
  switch (status) {
    case 'added':
      return s.statusAdded;
    case 'deleted':
      return s.statusDeleted;
    case 'renamed':
      return s.statusRenamed;
    case 'copied':
      return s.statusCopied;
    case 'typeChanged':
      return s.statusTypeChanged;
    default:
      return s.statusModified;
  }
}
