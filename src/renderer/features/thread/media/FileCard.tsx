import { memo, useState } from 'react';
import { isRunnablePath } from '../../../../shared/files';
import type { Language } from '../../../../shared/i18n';
import { extensionOf, type MediaKind } from '../../../../shared/media';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { Icon, type IconName } from '../../../ui/Icon';
import { IconButton } from '../../../ui/IconButton';
import { MiddleTruncate } from '../../../ui/Row';
import { useThread } from '../context';
import { thumbPixels, useImageSrc } from './source';
import { mediaStrings } from './strings';
import { MediaViewer } from './Viewer';
import { useOpenInViewer } from './viewer-context';

/** Bytes in words: "2.4 MB", "820 bytes". */
export function sizeWords(bytes: number, language: Language): string {
  const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte'] as const;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return new Intl.NumberFormat(language, {
    style: 'unit',
    unit: units[unit] as string,
    unitDisplay: unit === 0 ? 'long' : 'short',
    maximumFractionDigits: value < 10 && unit > 0 ? 1 : 0,
  }).format(value);
}

const ARCHIVE = new Set(['.zip', '.7z', '.rar', '.tar', '.gz', '.tgz', '.bz2', '.xz', '.zst']);
const SHEET = new Set(['.csv', '.tsv', '.xls', '.xlsx', '.xlsm', '.ods', '.parquet']);
const DOCUMENT = new Set(['.pdf', '.doc', '.docx', '.odt', '.rtf', '.epub', '.md', '.txt']);

/** The glyph of a file by what it is. */
export function fileGlyph(path: string, kind: MediaKind | null): IconName {
  if (kind === 'image') return 'image';
  if (kind === 'video') return 'video';
  if (kind === 'audio') return 'audio-lines';
  const ext = extensionOf(path);
  if (ARCHIVE.has(ext)) return 'archive';
  if (SHEET.has(ext)) return 'table';
  if (DOCUMENT.has(ext)) return 'file-text';
  return 'file';
}

export interface FileCardProps {
  readonly path: string;
  readonly name: string;
  /** Bytes; `null` when not known. */
  readonly bytes: number | null;
  /** `null`: a file the thread knows nothing more about (text, say). */
  readonly kind: MediaKind | null;
  /** Opens it with the system's app; without it the control is not there. */
  readonly onOpen?: () => void;
  /** Shows it in its folder; without it the control is not there. */
  readonly onReveal?: () => void;
}

/**
 * A file a turn made: its glyph (or, for a picture, the picture), its name and
 * size, and the two things to do with it: open it in its app, show it in its
 * folder. A program is never opened from here.
 */
export const FileCard = memo(function FileCard({
  path,
  name,
  bytes,
  kind,
  onOpen,
  onReveal,
}: FileCardProps) {
  const s = useStrings(mediaStrings);
  const language = useLanguage();
  const { actions } = useThread();
  const view = useOpenInViewer();
  const picture = kind === 'image';
  const src = useImageSrc(picture ? path : '', picture ? thumbPixels('card') : null);
  const [failed, setFailed] = useState(false);
  const [alone, setAlone] = useState(false);
  const open =
    onOpen ?? (actions.onOpenMedia === undefined ? undefined : () => actions.onOpenMedia?.(path));
  const reveal =
    onReveal ??
    (actions.onRevealMedia === undefined ? undefined : () => actions.onRevealMedia?.(path));
  const shows = picture && src !== undefined && !failed;
  return (
    <div className="md-card" data-file={name}>
      {shows ? (
        <button
          type="button"
          className="md-card-picture"
          aria-label={s.open(name)}
          onClick={() =>
            view === null ? setAlone(true) : view({ path, name, kind: 'image', stored: false })
          }
        >
          <img
            src={src}
            alt=""
            width={72}
            height={54}
            loading="lazy"
            decoding="async"
            draggable={false}
            onError={() => setFailed(true)}
          />
        </button>
      ) : (
        <span className="md-card-glyph">
          <Icon name={fileGlyph(path, kind)} />
        </span>
      )}
      <span className="md-card-text">
        <MiddleTruncate text={name} keep={10} />
        {bytes !== null && <span className="md-card-size">{sizeWords(bytes, language)}</span>}
      </span>
      <span className="md-card-tools">
        {open !== undefined && !isRunnablePath(path) && (
          <IconButton
            label={s.openWithApp}
            icon="external-link"
            size={24}
            tooltipSide="top"
            onClick={open}
          />
        )}
        {reveal !== undefined && (
          <IconButton
            label={s.showInFolder}
            icon="folder-open"
            size={24}
            tooltipSide="top"
            onClick={reveal}
          />
        )}
      </span>
      {alone && (
        <MediaViewer
          entries={[{ path, name, kind: 'image', stored: false }]}
          current={path}
          onCurrent={() => undefined}
          onClose={() => setAlone(false)}
        />
      )}
    </div>
  );
});
