/**
 * What may be attached, and why something is turned away. The rules are pure:
 * the composer feeds them what was dropped, pasted or picked and shows the
 * reasons they give.
 */

export const LIMITS = {
  /** Files and pictures in one message. */
  attachments: 20,
  /** One picture, in bytes. */
  imageBytes: 5 * 1024 * 1024,
  /** A whole message, in characters, folded pastes included. */
  messageChars: 200_000,
} as const;

const IMAGE_TYPES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
]);
const IMAGE_NAME = /\.(?:png|jpe?g|gif|webp)$/i;

/** One thing the person handed over, before it is known what it becomes. */
export interface Incoming {
  readonly name: string;
  /** The media type, when the system gave one. */
  readonly type: string;
  readonly size: number;
  readonly directory: boolean;
  /** Where it is on disk; `null` for something that only exists in the clipboard. */
  readonly path: string | null;
}

export type IncomingKind = 'image' | 'file' | 'folder';

/** A picture the tools can read is an image; any other file, pictures of other formats included, is a file. */
export function kindOf(item: Incoming): IncomingKind {
  if (item.directory) return 'folder';
  if (IMAGE_TYPES.has(item.type.toLowerCase())) return 'image';
  if (item.type === '' && IMAGE_NAME.test(item.name)) return 'image';
  return 'file';
}

export type RefusalReason =
  /** The tool of this thread cannot take pictures. */
  | 'noImages'
  /** The picture is over the size limit. */
  | 'tooLarge'
  /** The message already holds as many attachments as it may. */
  | 'tooMany'
  /** A file that is not on this computer's disk cannot be attached by path. */
  | 'noPath';

export interface Refusal {
  readonly name: string;
  readonly reason: RefusalReason;
}

export interface Accepted<T extends Incoming> {
  readonly item: T;
  readonly kind: IncomingKind;
}

export interface AttachPlan<T extends Incoming> {
  readonly accepted: readonly Accepted<T>[];
  readonly refused: readonly Refusal[];
}

/** Decides, in order, what is attached and what is turned away. */
export function planAttachments<T extends Incoming>(
  items: readonly T[],
  context: {
    /** Files and pictures already in the message. */
    readonly attached: number;
    /** Whether the thread's tool takes pictures. */
    readonly images: boolean;
  },
): AttachPlan<T> {
  const accepted: Accepted<T>[] = [];
  const refused: Refusal[] = [];
  for (const item of items) {
    const kind = kindOf(item);
    if (kind === 'image' && !context.images) {
      refused.push({ name: item.name, reason: 'noImages' });
    } else if (kind === 'image' && item.size > LIMITS.imageBytes) {
      refused.push({ name: item.name, reason: 'tooLarge' });
    } else if (kind !== 'image' && item.path === null) {
      refused.push({ name: item.name, reason: 'noPath' });
    } else if (context.attached + accepted.length >= LIMITS.attachments) {
      refused.push({ name: item.name, reason: 'tooMany' });
    } else {
      accepted.push({ item, kind });
    }
  }
  return { accepted, refused };
}

const BACKSLASH = String.fromCharCode(92);

/** The last segment of a path, whichever way its slashes lean. */
export function baseName(path: string): string {
  const trimmed = path.replace(/[/\\]+$/, '');
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf(BACKSLASH));
  return cut < 0 ? trimmed : trimmed.slice(cut + 1);
}

/** The folder part of a path, without the trailing slash; empty for a bare name. */
export function folderOf(path: string): string {
  const trimmed = path.replace(/[/\\]+$/, '');
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf(BACKSLASH));
  return cut <= 0 ? '' : trimmed.slice(0, cut);
}

/** A name for a picture that came without one, by its media type. */
export function pastedImageName(type: string, name: string): string {
  if (name !== '' && name !== 'image.png') return name;
  const kind = /^image\/(png|jpeg|gif|webp)$/.exec(type.toLowerCase())?.[1] ?? 'png';
  return `image.${kind === 'jpeg' ? 'jpg' : kind}`;
}

/** `1,536 KB`-style sizes are not needed here: megabytes with one decimal say enough. */
export function megabytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(bytes % (1024 * 1024) === 0 ? 0 : 1);
}
