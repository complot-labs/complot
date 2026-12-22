import type { ReactNode } from 'react';
import type { Attachment, ProviderId } from '../../../shared/sessions';
import type { IconName } from '../../ui/Icon';

/**
 * The composer's public types. The composer is a component with data and
 * callbacks: it never talks to the host itself. Whoever mounts it (a Code
 * thread, an agent conversation) hands it the lists it needs through the
 * small sources declared here.
 */

// -------------------------------------------------------------------- chips

/** A file or folder named with `@`. It is sent as `@path` inside the text. */
export interface MentionChip {
  readonly kind: 'mention';
  readonly id: string;
  /** What is written after the `@`: the path as the search source gave it. */
  readonly path: string;
  readonly name: string;
  readonly folder: boolean;
}

/** A dropped or picked file or folder. It is sent as an attachment; its name stays in the text. */
export interface FileChip {
  readonly kind: 'file';
  readonly id: string;
  readonly path: string;
  readonly name: string;
  readonly folder: boolean;
  /**
   * A clip (`makeClipPreview`): a frame of it and its length, for the chip.
   * Absent for any other file, and after a saved draft is read back.
   */
  readonly clip?: { readonly thumb: string | null; readonly seconds: number | null };
  /** A picture too large to go as one, sent as its path: a small `data:` picture of it for the chip. */
  readonly thumb?: string;
}

/** A pasted, dropped or picked picture. It is sent as an attachment. */
export interface ImageChip {
  readonly kind: 'image';
  readonly id: string;
  readonly path: string;
  readonly name: string;
  /** A small `data:` picture for the chip and its preview; `null` when none could be made. */
  readonly thumb: string | null;
}

/** A long paste, folded. It is sent as the text it holds and can be expanded back. */
export interface TextChip {
  readonly kind: 'text';
  readonly id: string;
  readonly text: string;
}

/**
 * A note the person wrote on lines of a change (or picked lines of a file).
 * It is sent as those lines with the note; its place stays in the text.
 */
export interface NoteChip {
  readonly kind: 'note';
  readonly id: string;
  readonly selection: Extract<Attachment, { kind: 'selection' }>;
}

/**
 * Something just handed to the box that is still being read (a picture made small, a frame looked
 * for in a clip): its tile stands in its place from the first moment, under the id its chip will
 * have. It is no part of the message yet: a draft and a send wait for the chip.
 */
export interface Arrival {
  readonly id: string;
  /** The thread it was handed to: it is drawn nowhere else. */
  readonly owner: string;
  readonly name: string;
  readonly kind: 'picture' | 'clip' | 'file' | 'folder';
  /** The picture itself, straight from the file; `null` for what has none to show yet. */
  readonly src: string | null;
}

/** Something atomic inside the text: it is inserted, moved over and deleted as one unit. */
export type ComposerChip = MentionChip | FileChip | ImageChip | TextChip | NoteChip;

/**
 * What the editor holds, in a form that survives JSON: `text` carries one
 * U+FFFC per chip, in the order of `chips`.
 */
export interface ComposerDraft {
  readonly text: string;
  readonly chips: readonly ComposerChip[];
  /** Set while the box holds a message taken up again (`editing.ts`). */
  readonly edit?: DraftEdit;
}

/** What an edit gives back when it is sent or dropped, and what its send rewrites. */
export interface DraftEdit {
  /** What the box held before; `null` when it held nothing. */
  readonly kept: ComposerDraft | null;
  /** The queued message a send rewrites in its place; `null`: a send is a new message. */
  readonly queuedId: string | null;
}

/** What a send hands to the caller: ready for `sessions.send`. */
export interface ComposerMessage {
  readonly text: string;
  readonly attachments: readonly Attachment[];
  /** `auto` follows the person's setting; `queue` or `steer` when they chose one. */
  readonly whenBusy: 'auto' | 'queue' | 'steer';
  /** The same message as the editor held it, to put back if the send fails. */
  readonly draft: ComposerDraft;
  /** The queued message this one rewrites, when that is what was being edited. */
  readonly replaces?: string;
}

// ------------------------------------------------------------------ sources

export interface FileHit {
  /** The path a mention writes: usually relative to the project. */
  readonly path: string;
  readonly name: string;
  readonly folder: boolean;
  /** Drawn in place of the file icon, when what is mentioned is not a file (an agent, say). */
  readonly lead?: ReactNode;
  /** Said beside the name in place of the folder. */
  readonly note?: string;
}

/** Fuzzy search over the project's files and folders, best first. An empty query lists what is likely. */
export type FileSearch = (query: string, signal: AbortSignal) => Promise<readonly FileHit[]>;

export interface ComposerCommand {
  readonly id: string;
  /** What is typed after the slash, exactly as its owner names it. */
  readonly name: string;
  /** `tool`: the coding tool's own command, written into the message. `app`: runs here. */
  readonly source: 'tool' | 'app';
  /** App commands: a short label in the interface language. Tool commands show `/name`. */
  readonly title?: string;
  readonly icon?: IconName;
  /** Tool commands: the tool's own description, shown on hover. Absent when it gives none. */
  readonly description?: string;
  /** App commands: what happens. Tool commands have none: they are sent as text. */
  readonly run?: () => void;
}

export interface StoredImage {
  readonly path: string;
  readonly name: string;
}

/** Where attachments come from. Without it the composer offers no attachments. */
export interface AttachSource {
  /** The path on disk of a file the person dropped or picked; `null` when it has none. */
  readonly pathOf: (file: File) => string | null;
  /** Keeps a pasted picture and says where it is. */
  readonly storeImage: (image: Blob, name: string) => Promise<StoredImage>;
}

// ------------------------------------------------------------ context strip

export interface ProjectOption {
  readonly id: string;
  readonly name: string;
  /** Shown in the tooltip. */
  readonly path: string;
}

/** Where a new thread runs: the project folder itself, or a worktree of its own. */
export type WorkspaceChoice = 'root' | 'worktree';

export interface BranchOption {
  readonly name: string;
  /** The repository's default branch: listed first. */
  readonly isDefault?: boolean;
}

/** A list that is read when its menu opens. An array is used as it is. */
export type ListSource<T> = readonly T[] | (() => Promise<readonly T[]>);

export interface ContextStripProps {
  readonly project: {
    readonly value: string | null;
    readonly options: ListSource<ProjectOption>;
    readonly onChange: (projectId: string) => void;
    /** Adds a folder as a project; shown as the last row of the menu. */
    readonly onAdd?: () => void;
  };
  /**
   * The project's folder is still being read: its workspace and branch come
   * when it is known, and a quiet line says so meanwhile.
   */
  readonly reading?: boolean;
  /** Omit when the folder is not a repository: there is nothing to choose. */
  readonly workspace?: {
    readonly value: WorkspaceChoice;
    readonly onChange: (value: WorkspaceChoice) => void;
  };
  /** The branch a new worktree starts from. Omit when it does not apply. */
  readonly branch?: {
    readonly value: string | null;
    readonly options: ListSource<BranchOption>;
    readonly onChange: (name: string) => void;
  };
  /**
   * The branch a new thread starts from is behind its copy on the remote: how far, and what
   * brings it up to date. With commits of its own it cannot be moved: then it only says so.
   */
  readonly behind?:
    | {
        readonly label: string;
        readonly tip: string;
        readonly onUpdate?: () => Promise<void>;
      }
    | undefined;
  /** Starts from the project's open issues. Absent when it has no code host. */
  readonly issues?: { readonly label: string; readonly onOpen: () => void };
}

// ------------------------------------------------------------------- handle

/** What a parent can ask of a mounted composer (the microphone writes through it). */
export interface ComposerHandle {
  focus(): void;
  /** Inserts text at the caret, as if typed. */
  insertText(text: string): void;
  getDraft(): ComposerDraft;
  setDraft(draft: ComposerDraft | null): void;
  /**
   * Takes up a message again (`messageDraft`): it fills the box, and what the box held comes
   * back once the edit is sent or dropped. `queuedId`: a message that waits, which the send
   * rewrites in its place (`ComposerMessage.replaces`). False: the box takes no words now.
   */
  edit(message: ComposerDraft, queuedId?: string): boolean;
  /** Attaches files as if they were dropped. */
  attach(files: readonly File[]): void;
  /** Whether it takes files now: its tool is ready and it was given where attachments come from. */
  canAttach(): boolean;
  /** Attaches the files of a drop let go elsewhere on its chat (folders as folders). */
  drop(transfer: DataTransfer): void;
}

/** A provider the person may switch to from the model picker. */
export interface ProviderPick {
  readonly providerId: ProviderId;
  /** The model picked in that provider's list. */
  readonly modelId: string;
}

export type Slot = ReactNode;
