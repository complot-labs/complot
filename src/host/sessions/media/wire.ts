import { fileURLToPath } from 'node:url';
import { mediaKindOf } from '../../../shared/media.ts';
import type { DriverMedia } from '../driver.ts';

/**
 * Pictures in the shapes tools send them. Two shapes cover every driver:
 *
 *   `{ type: 'image', data, mimeType }`           tool-server results, ACP content blocks
 *   `{ type: 'image', source: { type: 'base64', media_type, data } }`   stream-json tool results
 *
 * and a link to a local file (`{ type: 'resource_link', uri: 'file:///…' }`)
 * names a file instead of carrying it. Anything else is not media.
 */

/** Inline parts larger than this are not looked at (the store's cap is lower). */
const MAX_BASE64 = 32 * 1024 * 1024;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** A `file:` address as a path; `null` for anything else. */
export function fileUriPath(uri: unknown): string | null {
  if (typeof uri !== 'string' || !/^file:/i.test(uri)) return null;
  try {
    return fileURLToPath(uri);
  } catch {
    return null;
  }
}

/** One content part as media, or `null`. `origin` is what a named file is to the call. */
export function partMedia(part: unknown, origin: 'seen' | 'made' = 'seen'): DriverMedia | null {
  const block = record(part);
  if (block === null) return null;
  if (block.type === 'image') {
    const source = record(block.source);
    const mime = source === null ? block.mimeType : source.media_type;
    const data = source === null ? block.data : source.data;
    if (source !== null && source.type !== 'base64') return null;
    if (typeof mime === 'string' && typeof data === 'string' && data !== '') {
      return data.length > MAX_BASE64 ? null : { type: 'inline', mime, data };
    }
    const path = fileUriPath(block.uri);
    return path === null ? null : { type: 'path', path, origin };
  }
  if (block.type === 'resource_link') {
    const path = fileUriPath(block.uri);
    return path !== null && mediaKindOf(path) !== null ? { type: 'path', path, origin } : null;
  }
  return null;
}

/** Every media part of a content list. */
export function contentMedia(content: unknown, origin: 'seen' | 'made' = 'seen'): DriverMedia[] {
  if (!Array.isArray(content)) return [];
  const out: DriverMedia[] = [];
  for (const part of content) {
    const media = partMedia(part, origin);
    if (media !== null) out.push(media);
  }
  return out;
}
