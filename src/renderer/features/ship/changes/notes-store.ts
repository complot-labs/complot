import { useMemo } from 'react';
import { host } from '../../../lib/host';
import { createStore, useStore } from '../../../lib/store';
import { draftOf, setDraft, useCodeData } from '../../code/state';
import { messageTarget } from '../../code/workbench';
import {
  type LineNote,
  MAX_NOTES,
  noteAttachment,
  parseNotes,
  sameRange,
  storedNotes,
} from './notes';

/**
 * The notes of each thread, kept until they are sent or taken out: closing
 * the panel or the app keeps them. They are stored beside the thread's draft,
 * under a key of their own.
 */

const NONE: readonly LineNote[] = [];
const memory = new Map<string, readonly LineNote[]>();
const changes = createStore(0);

const keyOf = (threadId: string): string => `notes.${threadId}`;

/**
 * A deleted thread takes its notes with it, whether or not they were looked at
 * since the app started. Watched from the start (`registerShip`); returns the
 * function that stops watching.
 */
export function watchThreadNotes(): () => void {
  return host.on('sessions.threadRemoved', ({ id }) => {
    if (threadNotes(id).length > 0) write(id, NONE);
  });
}

export function threadNotes(threadId: string): readonly LineNote[] {
  const known = memory.get(threadId);
  if (known !== undefined) return known;
  const read = parseNotes(draftOf(keyOf(threadId)));
  if (read.length === 0) return NONE;
  memory.set(threadId, read);
  return read;
}

function write(threadId: string, next: readonly LineNote[]): void {
  memory.set(threadId, next.length === 0 ? NONE : next);
  setDraft(keyOf(threadId), storedNotes(next));
  changes.set((count) => count + 1);
}

/** The thread's notes, oldest first; drawn again when they change. */
export function useThreadNotes(threadId: string): readonly LineNote[] {
  const version = useStore(changes);
  // The stored drafts arrive with the Code section's first reading.
  const ready = useCodeData().ready;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` and `ready` say when to read again
  return useMemo(() => threadNotes(threadId), [threadId, version, ready]);
}

/**
 * Keeps a note. A second note on the very same lines replaces the first
 * one's words instead of standing beside it. `false` when the thread already
 * holds as many notes as one message can carry.
 */
export function addNote(threadId: string, note: LineNote): boolean {
  const notes = threadNotes(threadId);
  const twin = notes.find((other) => sameRange(other, note));
  if (twin !== undefined) {
    write(
      threadId,
      notes.map((other) => (other === twin ? { ...twin, note: note.note, at: note.at } : other)),
    );
    return true;
  }
  if (notes.length >= MAX_NOTES) return false;
  write(threadId, [...notes, note]);
  return true;
}

export function editNote(threadId: string, id: string, text: string): void {
  const notes = threadNotes(threadId);
  if (!notes.some((note) => note.id === id)) return;
  write(
    threadId,
    notes.map((note) => (note.id === id ? { ...note, note: text } : note)),
  );
}

export function removeNotes(threadId: string, ids: readonly string[]): void {
  const notes = threadNotes(threadId);
  const next = notes.filter((note) => !ids.includes(note.id));
  if (next.length !== notes.length) write(threadId, next);
}

/**
 * Sends the notes to the thread as one message. While a turn runs it follows
 * the person's rule for messages sent then (queue or steer). The notes are
 * taken out once the message is accepted; a failure leaves them in place.
 */
export async function sendNotes(threadId: string, notes: readonly LineNote[]): Promise<void> {
  if (notes.length === 0) return;
  await host.call('sessions.send', {
    threadId,
    text: '',
    attachments: notes.map(noteAttachment),
    whenBusy: 'auto',
  });
  removeNotes(
    threadId,
    notes.map((note) => note.id),
  );
}

/** Whether the thread's composer is on screen to take notes as chips. */
export function canAddToMessage(threadId: string): boolean {
  return messageTarget(threadId) !== null;
}

/** Moves the notes into the thread's message as chips, for the person to write around. */
export function addNotesToMessage(threadId: string, notes: readonly LineNote[]): boolean {
  const target = messageTarget(threadId);
  if (target === null || notes.length === 0) return false;
  for (const note of notes) target.add(noteAttachment(note));
  removeNotes(
    threadId,
    notes.map((note) => note.id),
  );
  target.focus();
  return true;
}
