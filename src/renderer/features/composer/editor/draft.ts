import type { ComposerChip, ComposerDraft } from '../types';
import { type Doc, fromDraft, newChipId } from './doc';

/**
 * Drafts cross two borders: they are saved by whoever owns the thread and
 * read back later, and a copied piece of a draft travels through the
 * clipboard. Both come back as unknown data and are checked here.
 */

const MAX_TEXT = 400_000;
const MAX_CHIPS = 100;
const MAX_PATH = 4096;
const MAX_NAME = 512;
/** A thumbnail is a small picture; anything bigger is not one of ours. */
export const MAX_THUMB = 160_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.length <= max ? value : null;
}

function parseChip(value: unknown): ComposerChip | null {
  if (!isRecord(value)) return null;
  const id = str(value.id, 64);
  if (id === null || id === '') return null;
  switch (value.kind) {
    case 'mention':
    case 'file': {
      const path = str(value.path, MAX_PATH);
      const name = str(value.name, MAX_NAME);
      if (path === null || path === '' || name === null) return null;
      return { kind: value.kind, id, path, name, folder: value.folder === true };
    }
    case 'image': {
      const path = str(value.path, MAX_PATH);
      const name = str(value.name, MAX_NAME);
      if (path === null || path === '' || name === null) return null;
      const thumb = str(value.thumb, MAX_THUMB);
      return {
        kind: 'image',
        id,
        path,
        name,
        thumb: thumb?.startsWith('data:image/') ? thumb : null,
      };
    }
    case 'text': {
      const text = str(value.text, MAX_TEXT);
      return text === null ? null : { kind: 'text', id, text };
    }
    default:
      return null;
  }
}

/** A saved draft, checked. `null` when it is not one. */
export function parseDraft(value: unknown): ComposerDraft | null {
  if (!isRecord(value)) return null;
  const text = str(value.text, MAX_TEXT);
  if (text === null || !Array.isArray(value.chips) || value.chips.length > MAX_CHIPS) return null;
  const chips: ComposerChip[] = [];
  const ids = new Set<string>();
  for (const entry of value.chips) {
    const chip = parseChip(entry);
    if (chip === null) return null;
    // Two chips never share an id: the view finds them by it.
    const unique = ids.has(chip.id) ? { ...chip, id: newChipId() } : chip;
    ids.add(unique.id);
    chips.push(unique);
  }
  const doc = fromDraft({ text, chips });
  return { text: doc.text, chips: doc.chips };
}

/** The clipboard format that keeps chips when a piece of a draft is copied inside the app. */
export const SLICE_TYPE = 'application/x-complot-composer+json';

export function encodeSlice(doc: Doc): string {
  return JSON.stringify({ text: doc.text, chips: doc.chips });
}

/** A copied piece, checked, with fresh chip ids so it can be pasted more than once. */
export function decodeSlice(raw: string): Doc | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  const draft = parseDraft(value);
  if (draft === null) return null;
  return { text: draft.text, chips: draft.chips.map((chip) => ({ ...chip, id: newChipId() })) };
}
