import { parseMediaUrl } from '../../../../shared/media';
import type { ComposerChip, ComposerDraft, DraftEdit, NoteChip } from '../types';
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

/** A picture a chip may show: one of our small ones, or a file of a thread, which the host checks. */
function isPicture(thumb: string | null): thumb is string {
  return thumb !== null && (thumb.startsWith('data:image/') || parseMediaUrl(thumb) !== null);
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
      const folder = value.folder === true;
      // A picture sent as its path keeps the picture its chip shows.
      const thumb = value.kind === 'file' && !folder ? str(value.thumb, MAX_THUMB) : null;
      if (isPicture(thumb)) return { kind: 'file', id, path, name, folder, thumb };
      return { kind: value.kind, id, path, name, folder };
    }
    case 'image': {
      const path = str(value.path, MAX_PATH);
      const name = str(value.name, MAX_NAME);
      if (path === null || path === '' || name === null) return null;
      const thumb = str(value.thumb, MAX_THUMB);
      return { kind: 'image', id, path, name, thumb: isPicture(thumb) ? thumb : null };
    }
    case 'text': {
      const text = str(value.text, MAX_TEXT);
      return text === null ? null : { kind: 'text', id, text };
    }
    case 'note': {
      const selection = parseSelection(value.selection);
      return selection === null ? null : { kind: 'note', id, selection };
    }
    default:
      return null;
  }
}

const MAX_NOTE = 20_000;

function lineNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 10_000_000
    ? value
    : null;
}

/** The lines and the note a note chip sends, checked as the host checks them. */
function parseSelection(value: unknown): NoteChip['selection'] | null {
  if (!isRecord(value) || value.kind !== 'selection') return null;
  const path = str(value.path, MAX_PATH);
  const text = str(value.text, MAX_TEXT);
  const startLine = lineNumber(value.startLine);
  const endLine = lineNumber(value.endLine);
  const note = value.note === null ? null : str(value.note, MAX_NOTE);
  if (path === null || path === '' || text === null || startLine === null || endLine === null) {
    return null;
  }
  if (note === null && value.note !== null) return null;
  return {
    kind: 'selection',
    path,
    startLine,
    endLine,
    text,
    note,
    ...(value.on === 'removed' || value.on === 'file' ? { on: value.on } : {}),
  };
}

/** Edits opened one over another that are read back; nobody opens as many. */
const MAX_EDITS = 8;

/** What an edit left open keeps. A part that cannot be read is let go; the message stays. */
function parseEdit(value: unknown, depth: number): DraftEdit | null {
  if (!isRecord(value) || depth >= MAX_EDITS) return null;
  const kept = readDraft(value.kept, depth + 1);
  const queuedId = str(value.queuedId, 128);
  return kept === null && queuedId === null ? null : { kept, queuedId };
}

/** A saved draft, checked. `null` when it is not one. */
export function parseDraft(value: unknown): ComposerDraft | null {
  return readDraft(value, 0);
}

function readDraft(value: unknown, depth: number): ComposerDraft | null {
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
  const edit = parseEdit(value.edit, depth);
  return { text: doc.text, chips: doc.chips, ...(edit === null ? {} : { edit }) };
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
