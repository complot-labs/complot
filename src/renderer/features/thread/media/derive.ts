/**
 * Which pictures and files the thread shows where: the row of thumbnails
 * under a group of steps, what a turn left under its answer, and the order
 * the viewer walks through. Pure: the parts call these with their items.
 */
import { isViewable, type MediaKind, mediaKindOf, nameOf } from '../../../../shared/media';
import type { Item, MediaRef } from '../../../../shared/sessions';
import type { WorkNode } from '../model';

/** Thumbnails a row shows before it says how many more there are. */
export const STRIP_MAX = 4;

/** One thing the viewer can show. */
export interface Viewable {
  readonly path: string;
  readonly name: string;
  readonly kind: MediaKind;
  /** It arrived as bytes and lives in the app's store, which may have let it go. */
  readonly stored: boolean;
}

/** A path compared the way Windows compares them. */
export function sameKey(path: string): string {
  return path.replace(/\//g, '\\').toLowerCase();
}

function viewable(ref: MediaRef): Viewable {
  return { path: ref.path, name: ref.name, kind: ref.kind, stored: ref.stored === true };
}

/**
 * What a group of steps saw, in order, once each: the pictures and clips of
 * its calls and of the calls their sub-agents made.
 */
export function stepMedia(nodes: readonly WorkNode[]): MediaRef[] {
  const out = new Map<string, MediaRef>();
  const visit = (node: WorkNode): void => {
    const { item } = node;
    if (item.kind === 'tool') {
      for (const ref of item.tool.media ?? []) {
        if (ref.origin !== 'seen' || (ref.kind !== 'image' && ref.kind !== 'video')) continue;
        if (!out.has(sameKey(ref.path))) out.set(sameKey(ref.path), ref);
      }
    }
    for (const child of node.children) visit(child);
  };
  for (const node of nodes) visit(node);
  return [...out.values()];
}

/** The first few of a list and how many are left. */
export function stripOf<T>(list: readonly T[], max = STRIP_MAX): { shown: T[]; more: number } {
  if (list.length <= max) return { shown: [...list], more: 0 };
  return { shown: list.slice(0, max), more: list.length - max };
}

/** Under an answer: the pictures as thumbnails, the clips as players, everything else as cards. */
export function splitMade(media: readonly MediaRef[]): {
  pictures: MediaRef[];
  clips: MediaRef[];
  files: MediaRef[];
} {
  const pictures: MediaRef[] = [];
  const clips: MediaRef[] = [];
  const files: MediaRef[] = [];
  for (const ref of media) {
    (ref.kind === 'image' ? pictures : ref.kind === 'video' ? clips : files).push(ref);
  }
  return { pictures, clips, files };
}

const IMAGE_TARGET = /!\[[^\]\n]*\]\(\s*(?:<([^>\n]+)>|([^)\s]+))/g;
const LINK_TARGET = /(?<!!)\[[^\]\n]*\]\(\s*(?:<([^>\n]+)>|([^)\s]+))/g;

/**
 * A link or image target as it reads on disk: percent escapes undone, a
 * `file:` prefix dropped. Remote addresses and anchors give `null`.
 */
export function localTarget(href: string): string | null {
  let target = href.trim();
  try {
    target = decodeURI(target);
  } catch {
    // Kept as written.
  }
  if (/^file:/i.test(target)) target = target.replace(/^file:\/*/i, '');
  if (target === '' || target.startsWith('#')) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(target) && !/^[a-z]:[\\/]/i.test(target)) return null;
  return target;
}

function targets(text: string, pattern: RegExp): string[] {
  if (!text.includes('](')) return [];
  const out: string[] = [];
  for (const match of text.matchAll(pattern)) {
    const target = localTarget(match[1] ?? match[2] ?? '');
    if (target !== null) out.push(target);
  }
  return out;
}

/** The local pictures an answer draws itself, as markdown images. */
export function imagesIn(texts: readonly string[]): string[] {
  return texts.flatMap((text) => targets(text, IMAGE_TARGET));
}

/**
 * What a turn made, less the pictures and clips its answer already draws: a
 * chart the answer shows is not shown again under it. A relative target matches the
 * end of a full path.
 */
export function unshownMedia(media: readonly MediaRef[], texts: readonly string[]): MediaRef[] {
  const drawn = imagesIn(texts).map((target) => sameKey(target).replace(/^\.[\\]/, ''));
  if (drawn.length === 0) return [...media];
  return media.filter((ref) => {
    if (ref.kind !== 'image' && ref.kind !== 'video') return true;
    const key = sameKey(ref.path);
    return !drawn.some((target) => key === target || key.endsWith(`\\${target}`));
  });
}

function isRelative(key: string): boolean {
  return !/^(?:[a-z]:\\|\\\\)/.test(key);
}

/** Two keys (see `sameKey`) for one file: equal, or one relative that ends the other. */
function sameFile(a: string, b: string): boolean {
  if (a === b) return true;
  const strip = (key: string): string => key.replace(/^\.\\/, '');
  if (isRelative(a) && !isRelative(b)) return b.endsWith(`\\${strip(a)}`);
  if (isRelative(b) && !isRelative(a)) return a.endsWith(`\\${strip(b)}`);
  return false;
}

/** Everything a thread can show in the viewer, in the order it appears. */
export function threadMedia(items: readonly Item[]): Viewable[] {
  const out: Viewable[] = [];
  const keys: string[] = [];
  const add = (entry: Viewable): void => {
    if (!isViewable(entry.kind)) return;
    const key = sameKey(entry.path);
    const at = keys.findIndex((known) => sameFile(known, key));
    if (at === -1) {
      keys.push(key);
      out.push(entry);
      return;
    }
    // An answer names a file relative to the folder that a step named in full: one file, by its full path.
    const known = keys[at];
    if (known !== undefined && isRelative(known) && !isRelative(key)) {
      keys[at] = key;
      out[at] = entry;
    }
  };
  const fromPath = (path: string): void => {
    const kind = mediaKindOf(path);
    if (kind !== null) add({ path, name: nameOf(path), kind, stored: false });
  };
  for (const item of items) {
    switch (item.kind) {
      case 'user':
        for (const attachment of item.attachments) {
          if (attachment.kind === 'image') {
            add({ path: attachment.path, name: attachment.name, kind: 'image', stored: false });
          } else if (attachment.kind === 'file' && mediaKindOf(attachment.path) === 'video') {
            add({ path: attachment.path, name: attachment.name, kind: 'video', stored: false });
          }
        }
        break;
      case 'tool':
        for (const ref of item.tool.media ?? []) add(viewable(ref));
        break;
      case 'text':
        for (const path of targets(item.text, IMAGE_TARGET)) fromPath(path);
        for (const path of targets(item.text, LINK_TARGET)) fromPath(path);
        break;
      case 'turnEnd':
        for (const ref of item.summary.media ?? []) add(viewable(ref));
        break;
      default:
        break;
    }
  }
  return out;
}
