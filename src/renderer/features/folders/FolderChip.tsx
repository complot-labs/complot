/**
 * A folder named in an answer, as a chip that opens it.
 *
 * The markdown renderer hands over what could be a folder (running text, an
 * inline code, a link's target) with what it would have drawn anyway. That is
 * what stands there until the host says the candidate is a folder, and for
 * good when it is not. A block that is still being written costs one
 * assignment per piece: nothing is looked for until it is done.
 */
import { memo, type ReactNode, useCallback, useEffect, useSyncExternalStore } from 'react';
import { useStrings } from '../../lib/i18n';
import { Icon } from '../../ui/Icon';
import { Tooltip } from '../../ui/Tooltip';
import { useThread } from '../thread/context';
import { localTarget } from '../thread/media/derive';
import { codeFolder, linkFolder, splitFolders } from './find';
import { openFolder } from './open';
import { askedPath } from './scope';
import { folderChecks, ownProject, sawWriting } from './store';
import { folderStrings } from './strings';
import './folders.css';

/** In the text's own face, or the code's: the chip takes over the box an inline code draws. */
type Look = 'text' | 'code';

interface ChipProps {
  readonly folder: string;
  readonly base: string;
  readonly asked: string;
  readonly written: string;
  readonly look: Look;
  readonly children: ReactNode;
}

function FolderChip({ folder, base, asked, written, look, children }: ChipProps) {
  const s = useStrings(folderStrings);
  return (
    <Tooltip label={folder} side="top" align="start">
      <a
        className="fd-chip"
        data-look={look}
        href={`#${folder}`}
        aria-label={s.folder(folder)}
        onClick={(event) => {
          event.preventDefault();
          openFolder({ folder, base, asked, written });
        }}
      >
        <Icon name="folder" size={12} className="fd-glyph" />
        {children}
      </a>
    </Tooltip>
  );
}

const NOTHING = (): void => undefined;
const UNSUBSCRIBED = (): (() => void) => NOTHING;

interface RefProps {
  /** The candidate as written. */
  readonly path: string;
  readonly look: Look;
  /** What stands there until the host says it is a folder, and for good when it is not. */
  readonly fallback: ReactNode;
  /** The chip's name: the text as the answer wrote it. */
  readonly children: ReactNode;
}

/** A candidate of a finished block: itself until known, a chip once the host says it is a folder. */
const FolderRef = memo(function FolderRef({ path, look, fallback, children }: RefProps) {
  const base = useThread().cwd ?? null;
  const asked = base === null ? path : askedPath(base, path, ownProject(base));
  const subscribe = useCallback(
    (notify: () => void) =>
      base === null ? UNSUBSCRIBED() : folderChecks.subscribe(base, asked, notify),
    [base, asked],
  );
  const state = useSyncExternalStore(subscribe, () =>
    base === null ? undefined : folderChecks.known(base, asked),
  );
  useEffect(() => {
    if (base !== null) folderChecks.want(base, asked);
  }, [base, asked]);
  if (base === null || typeof state !== 'string') return fallback;
  return (
    <FolderChip folder={state} base={base} asked={asked} written={path} look={look}>
      {children}
    </FolderChip>
  );
});

/**
 * Running text: its folder candidates as references. The very same string
 * when it holds none, or while its block is still being written.
 */
export function foldersInText(text: string, key: string, live: boolean): ReactNode {
  if (live) {
    sawWriting();
    return text;
  }
  const pieces = splitFolders(text);
  if (pieces === null) return text;
  return pieces.map((piece, index) =>
    typeof piece === 'string' ? (
      piece
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: pieces of one text have no identity but their position
      <FolderRef key={`${key}d${index}`} path={piece.path} look="text" fallback={piece.text}>
        {piece.text}
      </FolderRef>
    ),
  );
}

/** An inline code that may name a folder: `code` is what the renderer drew for it. */
export function folderInCode(text: string, code: ReactNode, key: string, live: boolean): ReactNode {
  if (live) {
    sawWriting();
    return code;
  }
  const path = codeFolder(text);
  if (path === null) return code;
  return (
    <FolderRef key={key} path={path} look="code" fallback={code}>
      {code}
    </FolderRef>
  );
}

/**
 * A link whose target may be a folder: `drawn` is what the renderer made of
 * it (a file's link, or text that only looks like a link), `label` the link's
 * own text.
 */
export function folderInLink(
  href: string,
  label: ReactNode,
  drawn: ReactNode,
  key: string,
  live: boolean,
): ReactNode {
  if (live) {
    sawWriting();
    return drawn;
  }
  const target = localTarget(href);
  const path = target === null ? null : linkFolder(target);
  if (path === null) return drawn;
  return (
    <FolderRef key={key} path={path} look="text" fallback={drawn}>
      {label}
    </FolderRef>
  );
}
