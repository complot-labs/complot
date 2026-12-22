/**
 * Media in a conversation: the pictures, clips, sounds and other files a step
 * saw or a turn made. The host keeps what arrives inline in a store of its own
 * and decides which files the window may read; main serves them on their own
 * scheme. This file holds what every side agrees on: kinds, types, the
 * address of a file, and the RPC contract of the `media` domain.
 *
 * Payload rule (see rpc/spec.ts): plain JSON only.
 */
import type { MediaKind } from './sessions';

export type { MediaKind, MediaRef } from './sessions';

/** The scheme main serves media on. Never the app's own origin: a file is never the app. */
export const MEDIA_SCHEME = 'complot-media';
const MEDIA_HOST = 'thread';

const IMAGE: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
};

const VIDEO: Readonly<Record<string, string>> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.ogv': 'video/ogg',
};

const AUDIO: Readonly<Record<string, string>> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.weba': 'audio/webm',
};

/**
 * Files that are not text to read as a diff: documents, archives, data,
 * pictures and clips the window cannot draw. They show as cards.
 */
const FILE = new Set([
  '.pdf',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.xlsm',
  '.ppt',
  '.pptx',
  '.odt',
  '.ods',
  '.odp',
  '.rtf',
  '.epub',
  '.zip',
  '.7z',
  '.rar',
  '.tar',
  '.gz',
  '.tgz',
  '.bz2',
  '.xz',
  '.zst',
  '.csv',
  '.tsv',
  '.parquet',
  '.sqlite',
  '.sqlite3',
  '.db',
  '.npy',
  '.npz',
  '.h5',
  '.psd',
  '.ai',
  '.tif',
  '.tiff',
  '.heic',
  '.mkv',
  '.avi',
  '.wmv',
  '.flv',
  '.wma',
  '.ttf',
  '.otf',
  '.woff',
  '.woff2',
]);

/** The extension of a path, lower case, with its dot; `''` when there is none. */
export function extensionOf(path: string): string {
  const name = path.slice(Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')) + 1);
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot).toLowerCase();
}

/** The last part of a path. */
export function nameOf(path: string): string {
  return path.slice(Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')) + 1) || path;
}

/** Files of the file kind that are plain text: a code view can show them. */
const PLAIN = new Set(['.csv', '.tsv']);

/** A file card's file that reads as text (a table as CSV), not one only its own app opens. */
export function isPlainFile(path: string): boolean {
  return PLAIN.has(extensionOf(path));
}

/**
 * A document or an archive only its own app opens. Git calls some of them text (a small PDF): their
 * lines say nothing to anyone, so they are counted and shown as one file.
 */
export function isOpaqueFile(path: string): boolean {
  const ext = extensionOf(path);
  return FILE.has(ext) && !PLAIN.has(ext);
}

/** What a file is by its extension; `null` for text (and anything else read as a diff). */
export function mediaKindOf(path: string): MediaKind | null {
  const ext = extensionOf(path);
  if (ext in IMAGE) return 'image';
  if (ext in VIDEO) return 'video';
  if (ext in AUDIO) return 'audio';
  if (FILE.has(ext)) return 'file';
  return null;
}

/** The type the window is told, for kinds it can draw or play; `null` otherwise. */
export function mediaMime(path: string): string | null {
  const ext = extensionOf(path);
  return IMAGE[ext] ?? VIDEO[ext] ?? AUDIO[ext] ?? null;
}

/** Whether the window can show it in the viewer (a picture, a clip, a sound). */
export function isViewable(kind: MediaKind): boolean {
  return kind === 'image' || kind === 'video' || kind === 'audio';
}

const INLINE: Readonly<Record<string, string>> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/bmp': '.bmp',
  'image/avif': '.avif',
};

/** The extension a picture that arrived inline is kept under; `null` for types never kept. */
export function inlineExtension(mime: string): string | null {
  return INLINE[mime.trim().toLowerCase()] ?? null;
}

/** Widths the window may ask a thumbnail at: a short list keeps the cache small. */
export const THUMB_WIDTHS = [96, 128, 192, 256, 384, 512] as const;

/** The smallest listed width that covers `pixels`. */
export function thumbWidth(pixels: number): number {
  for (const width of THUMB_WIDTHS) if (width >= pixels) return width;
  return THUMB_WIDTHS[THUMB_WIDTHS.length - 1] as number;
}

const THREAD_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,79}$/;
const MAX_PATH = 4096;

/**
 * The address of a file of a thread. The window names the thread and the
 * path; the host decides whether that thread may show that file. `width`
 * asks for a thumbnail no wider than that.
 */
export function mediaUrl(threadId: string, path: string, width: number | null = null): string {
  const query = `p=${encodeURIComponent(path)}${width === null ? '' : `&w=${thumbWidth(width)}`}`;
  return `${MEDIA_SCHEME}://${MEDIA_HOST}/${encodeURIComponent(threadId)}/${encodeURIComponent(nameOf(path))}?${query}`;
}

/** The address of the whole picture behind a thumbnail made by {@link mediaUrl}; any other address as it is. */
export function wholePicture(src: string): string {
  const asked = parseMediaUrl(src);
  return asked === null ? src : mediaUrl(asked.threadId, asked.path);
}

export interface MediaRequest {
  readonly threadId: string;
  readonly path: string;
  readonly width: number | null;
}

/** Reads an address made by {@link mediaUrl}; `null` for anything else. */
export function parseMediaUrl(url: string): MediaRequest | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== `${MEDIA_SCHEME}:` || parsed.host !== MEDIA_HOST) return null;
  const threadId = decodeURIComponent(parsed.pathname.split('/')[1] ?? '');
  const path = parsed.searchParams.get('p');
  if (!THREAD_ID.test(threadId) || path === null || path === '' || path.length > MAX_PATH) {
    return null;
  }
  const w = parsed.searchParams.get('w');
  let width: number | null = null;
  if (w !== null) {
    const asked = Number(w);
    if (!(THUMB_WIDTHS as readonly number[]).includes(asked)) return null;
    width = asked;
  }
  return { threadId, path, width };
}

/** What the host lets main serve: the file, resolved, with its type. */
export interface MediaAccess {
  readonly path: string;
  readonly mime: string;
  readonly kind: MediaKind;
  readonly bytes: number;
  readonly mtime: number;
  /** A picture's width in pixels, read from its header; null when it cannot be read. */
  readonly width?: number | null;
}

/** RPC contract of the media domain. Every method checks the path against the thread. */
export interface MediaDomain {
  methods: {
    /**
     * Whether the thread may show this file, and what it is. `null` when it
     * may not (outside the thread's folder and named by none of its items),
     * when it is gone, or when it is not a picture, a clip or a sound.
     */
    access: {
      params: { readonly threadId: string; readonly path: string };
      result: MediaAccess | null;
    };
    /** Opens the file with the system's app for it. Programs are never opened. */
    open: { params: { readonly threadId: string; readonly path: string }; result: void };
    /** Shows the file selected in its folder. */
    reveal: { params: { readonly threadId: string; readonly path: string }; result: void };
    /** Puts the file itself on the system clipboard, to paste in a folder or another app. */
    copyFile: { params: { readonly threadId: string; readonly path: string }; result: void };
    /** Asks where to save a copy and writes it there. `null` when the person cancelled. */
    saveCopy: {
      /** `name`: the name offered in the dialog (a kept picture's file is named by its content). */
      params: { readonly threadId: string; readonly path: string; readonly name?: string };
      result: { readonly path: string } | null;
    };
  };
  events: Record<string, never>;
}
