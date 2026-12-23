import { useState } from 'react';
import { Button, IconButton, Popover } from '../../../ui';
import type { ShipWords } from '../strings';
import type { LineNote } from './notes';

export interface NotesBarProps {
  readonly notes: readonly LineNote[];
  readonly words: ShipWords;
  readonly sending: boolean;
  /** The thread's message is on screen to take the notes as chips. */
  readonly canAdd: boolean;
  /** "Add to message", or what adding is called where they go. */
  readonly addLabel: string;
  readonly onShow: (note: LineNote) => void;
  readonly onRemove: (id: string) => void;
  readonly onAddToMessage: () => void;
  /** Absent where there is no thread to send them to. */
  readonly onSend?: () => void;
}

/** Where a note points, short: the file's name and its lines. */
function placeOf(note: LineNote, s: ShipWords): string {
  const name = note.path.slice(note.path.lastIndexOf('/') + 1);
  if (note.on === 'file') return name;
  return note.on === 'removed'
    ? s.noteOnRemoved(name, note.startLine, note.endLine)
    : s.noteOn(name, note.startLine, note.endLine);
}

/**
 * The thread's notes, gathered across files and turns: how many, the list
 * behind that count, and the two things to do with them.
 */
export function NotesBar({
  notes,
  words: s,
  sending,
  canAdd,
  addLabel,
  onShow,
  onRemove,
  onAddToMessage,
  onSend,
}: NotesBarProps) {
  const [open, setOpen] = useState(false);
  return (
    <div className="ship-bar ship-notes-bar" data-ship="notes-bar">
      <Popover
        title={s.notesTitle}
        hideTitle
        side="top"
        align="start"
        open={open}
        onOpenChange={setOpen}
        className="ship-notes-pop"
        trigger={
          <Button
            variant="quiet"
            size={28}
            icon="message-square-text"
            className="ship-notes-count"
            data-ship="notes-count"
          >
            {s.notesCount(notes.length)}
          </Button>
        }
      >
        <ul className="ship-notes-list">
          {notes.map((note) => (
            <li key={note.id} className="ship-notes-item">
              <button
                type="button"
                className="ship-notes-main"
                onClick={() => {
                  setOpen(false);
                  onShow(note);
                }}
              >
                <span className="ship-notes-place">{placeOf(note, s)}</span>
                <span className="ship-notes-text">{note.note}</span>
              </button>
              <IconButton
                label={s.removeNote}
                icon="x"
                size={24}
                onClick={() => {
                  if (notes.length === 1) setOpen(false);
                  onRemove(note.id);
                }}
              />
            </li>
          ))}
        </ul>
      </Popover>
      <span className="ship-grow" />
      {canAdd && (
        <Button
          variant={onSend === undefined ? 'primary' : 'outline'}
          size={28}
          data-ship="notes-add"
          onClick={onAddToMessage}
        >
          {addLabel}
        </Button>
      )}
      {onSend !== undefined && (
        <Button
          variant="primary"
          size={28}
          icon="arrow-up"
          loading={sending}
          data-ship="notes-send"
          onClick={onSend}
        >
          {s.notesSend}
        </Button>
      )}
    </div>
  );
}
