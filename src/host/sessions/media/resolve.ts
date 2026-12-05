import { isAbsolute, resolve } from 'node:path';
import { mediaKindOf } from '../../../shared/media';
import type { MediaRef, ToolCall } from '../../../shared/sessions';
import type { DriverMedia } from '../driver';
import { probeFile } from './probe';
import type { MediaStore } from './store';

/**
 * The media of one tool call: what the tool reported (bytes in its result,
 * files it named) and, when it reported nothing about a file, the file the
 * call was about: a picture it read, or a picture, clip, sound or document
 * it wrote. Called on every update of the call; what was found before stays.
 */

/** A call shows at most this many; a tool that returns more is rare and the rest add nothing. */
export const MEDIA_PER_CALL = 12;
/** A turn lists at most this many files it made. */
export const MEDIA_PER_TURN = 24;

/** The key of a path for comparisons: Windows paths are not case sensitive. */
export function pathKey(path: string): string {
  return path.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
}

/** A path as the thread names it, made absolute against its folder; `null` when relative with no folder. */
export function absoluteIn(path: string, cwd: string): string | null {
  const clean = path.trim().replace(/^file:\/\/\/?/i, '');
  if (clean === '') return null;
  if (isAbsolute(clean)) return resolve(clean);
  return cwd.trim() === '' ? null : resolve(cwd, clean);
}

/** The file a call is about, when it names one. */
export function targetOf(tool: ToolCall): string | null {
  const detail = tool.detail;
  if (detail?.type === 'read' || detail?.type === 'edit') {
    return detail.path.trim() === '' ? null : detail.path;
  }
  // Any other tool: its one-line target, when that is a path to a media file.
  if (tool.category === 'other' || tool.category === 'browser') {
    const title = tool.title.trim();
    const plainPath = !/[\r\n\t]/.test(title) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(title);
    if (title !== '' && plainPath && mediaKindOf(title) !== null) return title;
  }
  return null;
}

export interface ResolveInput {
  readonly threadId: string;
  readonly cwd: string;
  readonly tool: ToolCall;
  /** What the driver reported with this update. */
  readonly given: readonly DriverMedia[];
  /** What this call showed before this update. */
  readonly known: readonly MediaRef[];
  readonly store: MediaStore;
}

export function resolveToolMedia(input: ResolveInput): MediaRef[] {
  const { tool, cwd, given, known, store, threadId } = input;
  const out = new Map<string, MediaRef>();
  for (const ref of known) out.set(pathKey(ref.path), ref);

  // The file the call was about. A picture it read is shown from the file,
  // not from the copy the tool sent the model (which may be scaled down).
  let fromFile = false;
  const target = targetOf(tool);
  const path = target === null ? null : absoluteIn(target, cwd);
  if (path !== null) {
    const kind = mediaKindOf(path);
    if (tool.category === 'edit') {
      if (kind !== null && tool.status === 'done') {
        const ref = probeFile(path, 'made');
        if (ref !== null) out.set(pathKey(path), ref);
      }
    } else if (kind === 'image' || kind === 'video') {
      if (out.has(pathKey(path))) fromFile = true;
      else {
        const ref = probeFile(path, 'seen');
        if (ref !== null) {
          out.set(pathKey(path), ref);
          fromFile = true;
        }
      }
    }
  }

  let stored = 0;
  for (const media of given) {
    if (out.size >= MEDIA_PER_CALL) break;
    if (media.type === 'path') {
      const path = absoluteIn(media.path, cwd);
      if (path === null || out.has(pathKey(path))) continue;
      const ref = probeFile(path, media.origin);
      if (ref !== null) out.set(pathKey(path), ref);
      continue;
    }
    if (fromFile && tool.category === 'read') continue;
    const ref = store.put(threadId, media.mime, media.data, 'seen');
    if (ref === null || out.has(pathKey(ref.path))) continue;
    // Kept by its content, shown by the call that saw it: "Screenshot.png", not a hash.
    stored += 1;
    out.set(pathKey(ref.path), { ...ref, name: storedName(tool, stored, ref.name) });
  }
  return [...out.values()].slice(0, MEDIA_PER_CALL);
}

/** What a picture a call returned as bytes is called: the call's title, numbered after the first. */
export function storedName(
  tool: Pick<ToolCall, 'title' | 'name'>,
  nth: number,
  file: string,
): string {
  const dot = file.lastIndexOf('.');
  const extension = dot > 0 ? file.slice(dot) : '';
  const title = tool.title.trim() || tool.name.split(/[._]+/).pop() || '';
  // No path characters and no control characters: it becomes a file name when saved.
  const plain = Array.from(title, (char) => (char.charCodeAt(0) < 32 ? ' ' : char)).join('');
  const base =
    plain
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60) || 'Picture';
  return `${base}${nth > 1 ? ` ${nth}` : ''}${extension}`;
}

/** The files a turn made, from its calls, in order, once each. */
export function madeByCalls(calls: readonly ToolCall[]): MediaRef[] {
  const out = new Map<string, MediaRef>();
  for (const call of calls) {
    for (const ref of call.media ?? []) {
      if (ref.origin !== 'made' || out.has(pathKey(ref.path))) continue;
      out.set(pathKey(ref.path), ref);
    }
  }
  return [...out.values()].slice(0, MEDIA_PER_TURN);
}

/** Two lists merged by path: entries of `next` replace those of `previous`, order kept. */
export function mergeMedia(
  previous: readonly MediaRef[],
  next: readonly MediaRef[],
  limit: number,
): MediaRef[] {
  const out = new Map<string, MediaRef>();
  for (const ref of previous) out.set(pathKey(ref.path), ref);
  for (const ref of next) out.set(pathKey(ref.path), ref);
  return [...out.values()].slice(0, limit);
}
