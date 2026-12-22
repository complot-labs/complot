/**
 * What may be attached, and why something is turned away. The rules are pure:
 * the composer feeds them what was dropped, pasted or picked and shows the
 * reasons they give.
 */

import type { ComposerChip } from './types';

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
const VIDEO_TYPES: ReadonlySet<string> = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
const VIDEO_NAME = /\.(?:mp4|m4v|webm|mov)$/i;

/** What the picker for pictures and videos offers: every format `kindOf` reads as one. */
export const MEDIA_ACCEPT = [...IMAGE_TYPES, ...VIDEO_TYPES, '.m4v'].join(',');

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

/**
 * `image`: a picture a tool can look at. `video`: a clip; no tool takes one
 * as content, so it is sent as its path and the tool works on the file with
 * its own means. `file`: anything else, pictures of other formats included.
 */
export type IncomingKind = 'image' | 'video' | 'file' | 'folder';

export function kindOf(item: Incoming): IncomingKind {
  if (item.directory) return 'folder';
  const type = item.type.toLowerCase();
  if (IMAGE_TYPES.has(type)) return 'image';
  if (VIDEO_TYPES.has(type)) return 'video';
  if (type === '' && IMAGE_NAME.test(item.name)) return 'image';
  if ((type === '' || type.startsWith('video/')) && VIDEO_NAME.test(item.name)) return 'video';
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

/**
 * Decides, in order, what is attached and what is turned away. Every tool
 * gets every picture and clip it can be given: a picture goes as a picture
 * to a tool that looks at them, and as its path to one that does not (the
 * thread's driver decides the form). A picture on disk that is too large to
 * send as content goes as its path too; only what exists nowhere but the
 * clipboard can be turned away for its size.
 */
export function planAttachments<T extends Incoming>(
  items: readonly T[],
  context: {
    /** Files and pictures already in the message. */
    readonly attached: number;
    /** Whether the thread's tool looks at pictures itself. */
    readonly images: boolean;
  },
): AttachPlan<T> {
  const accepted: Accepted<T>[] = [];
  const refused: Refusal[] = [];
  for (const item of items) {
    let kind = kindOf(item);
    if (kind === 'image' && item.size > LIMITS.imageBytes && item.path !== null) kind = 'file';
    if (kind === 'image' && item.size > LIMITS.imageBytes) {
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

/**
 * What a chip draws as a picture: the picture itself for an image whose thumbnail could be made,
 * and for a picture too large to go as one (it goes as its path); `null` for what is drawn as a
 * name with a glyph (any other file, a folder, a clip, a mention, text).
 */
export function pictureOf(chip: ComposerChip): string | null {
  if (chip.kind === 'image') return chip.thumb;
  return chip.kind === 'file' && !chip.folder ? (chip.thumb ?? null) : null;
}

/**
 * What a file or picture of the row above the text draws as a tile: its picture, or a frame of a
 * clip; `null` for what stays a compact chip (any other file, a folder, a clip with no frame).
 */
export function tileOf(chip: ComposerChip): string | null {
  const picture = pictureOf(chip);
  if (picture !== null) return picture;
  return chip.kind === 'file' && !chip.folder ? (chip.clip?.thumb ?? null) : null;
}

/** A clip whose frame could be read: its tile says that it plays, and for how long. */
export function isClip(chip: ComposerChip): boolean {
  return chip.kind === 'file' && chip.clip !== undefined && pictureOf(chip) === null;
}

/** A clip's length as a player writes it: `0:07`, `12:30`, `1:02:03`. */
export function clipLength(seconds: number): string {
  const whole = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

const BACKSLASH = String.fromCharCode(92);

/** The last segment of a path, whichever way its slashes lean. */
export function baseName(path: string): string {
  const trimmed = path.replace(/[/\\]+$/, '');
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf(BACKSLASH));
  return cut < 0 ? trimmed : trimmed.slice(cut + 1);
}

/** A note's place, short: `app.ts:12–14`; only the file's name for a note on a whole file. */
export function noteLabel(selection: {
  readonly path: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly on?: 'removed' | 'file';
}): string {
  const name = baseName(selection.path);
  if (selection.on === 'file') return name;
  return selection.startLine === selection.endLine
    ? `${name}:${selection.startLine}`
    : `${name}:${selection.startLine}\u2013${selection.endLine}`;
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
