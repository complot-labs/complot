import './composer.css';
import {
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { withRecentModel } from '../../../shared/composer';
import { wholePicture } from '../../../shared/media';
import type {
  ContextUsage,
  ProviderId,
  ProviderStatus,
  SessionControl,
  ThreadState,
} from '../../../shared/sessions';
import { caretIsElsewhere } from '../../lib/caret';
import { useStrings } from '../../lib/i18n';
import { getSetting, setSetting, useSetting } from '../../lib/settings';
import { MOTION } from '../../styles/motion';
import { Button } from '../../ui/Button';
import { cx } from '../../ui/cx';
import { toast } from '../../ui/Toast';
import { keepTile } from '../../ui/tile-memory';
import { ComposerSignIn, SignInOr } from '../accounts';
import { ImageViewer } from '../thread/ProseImage';
import { Attached } from './Attached';
import {
  baseName,
  clipLength,
  type Incoming,
  type IncomingKind,
  kindOf,
  LIMITS,
  MEDIA_ACCEPT,
  megabytes,
  pastedImageName,
  pictureOf,
  planAttachments,
  type RefusalReason,
  tileOf,
} from './attachments';
import { notReadyWords } from './blocked';
import { ChipBody } from './Chip';
import { ContextStrip } from './ContextStrip';
import { type AddRun, ControlsRow } from './controls/ControlsRow';
import { ModelControl } from './controls/ModelControl';
import { can, sendKind, splitControls, whyNot } from './controls/model';
import type { ControlScope } from './controls/parts';
import { SendButton } from './controls/SendButton';
import { Editor } from './Editor';
import { beginEdit, sameDoc, savedDraft } from './editing';
import { onThreadChange } from './editor/carry';
import type { CoreListener, EditorCore } from './editor/core';
import {
  attachmentCount,
  caret,
  chipAt,
  type Doc,
  EMPTY_DOC,
  fromDraft,
  isBlankDoc,
  isCollapsed,
  joinAttached,
  newChipId,
  pastedDoc,
  plainText,
  replaceSelection,
  selEnd,
  selStart,
  splitAttached,
  textDoc,
  toDraft,
  toMessage,
} from './editor/doc';
import { caretLine } from './editor/dom';
import { decodeSlice, parseDraft, SLICE_TYPE } from './editor/draft';
import { keyIntent, recallStep, stepIndex } from './editor/keys';
import {
  acceptCommandText,
  acceptMention,
  clearTrigger,
  filterCommands,
  findTrigger,
  sameTrigger,
  type Trigger,
} from './editor/triggers';
import { type ComposerPlace, PlaceRow } from './PlaceRow';
import { composerStrings } from './strings';
import { itemCount, rowId, type TriggerItems, TriggerMenu } from './TriggerMenu';
import { makeClipPreview, makeThumbnail } from './thumbnail';
import type {
  Arrival,
  AttachSource,
  ComposerChip,
  ComposerCommand,
  ComposerDraft,
  ComposerHandle,
  ComposerMessage,
  ContextStripProps,
  DraftEdit,
  FileHit,
  FileSearch,
  ProviderPick,
} from './types';

export interface ComposerProps {
  readonly ref?: Ref<ComposerHandle>;
  /**
   * The thread this composer writes to. The draft, the recalled messages and
   * the one confirmation for unrestricted values belong to it; when it
   * changes the editor is loaded from `initialDraft`.
   */
  readonly threadId: string;
  /** Every tool the app knows, with its state (`sessions.providers`). */
  readonly providers: readonly ProviderStatus[];
  /** The thread's tool; `null` when there is none to use. */
  readonly providerId: ProviderId | null;
  /** The thread's controls, exactly as the tool reports them (`sessions.controls`). */
  readonly controls: readonly SessionControl[];
  readonly onControlChange: (controlId: string, value: string) => void;
  /** The thread may still change tool: the model picker's rail then lists every tool. */
  readonly canSwitchProvider?: boolean;
  /** A model of another tool was picked in the rail. */
  readonly onProviderChange?: (pick: ProviderPick) => void;
  /**
   * A begun conversation: the picker's rail holds its tool first, then the other
   * ready tools; a model of another tool moves the conversation there (a hand-off
   * with a brief).
   */
  readonly onHandOff?: (pick: ProviderPick) => void;
  /** The controls another tool would start with, to list its models in the picker. */
  readonly loadControls?: (providerId: ProviderId) => Promise<readonly SessionControl[]>;
  /** Opens the account settings of a tool that is signed out or missing (`null`: no tool at all). */
  readonly onOpenProviderSettings?: (providerId: ProviderId | null) => void;
  /** Default `idle`. `running` and `waiting` turn Send into Stop, Queue or the split choice. */
  readonly state?: ThreadState;
  /** The thread has a session already: a control that applies to a new session says so. */
  readonly started?: boolean;
  /** Fills the context ring; the ring is absent when the tool reports no window. */
  readonly context?: ContextUsage | null;
  /** The source behind `@`. Without it `@` is only a character. */
  readonly files?: FileSearch;
  /** The commands behind `/`: the tool's own and the app's, in the order to list them. */
  readonly commands?: readonly ComposerCommand[];
  /** Where attachments come from. Without it nothing can be attached. */
  readonly attach?: AttachSource;
  /** Earlier messages of the thread, newest first, for Up in an empty editor. Default: what this composer sent. */
  readonly recall?: readonly (string | ComposerDraft)[];
  /** Read when `threadId` changes, never in between. Unknown data is fine: it is checked. */
  readonly initialDraft?: unknown;
  /**
   * The draft `threadId` was just made from by this composer's own Send (a new thread's
   * draft, as the thread it started takes its place). The box then keeps what it holds
   * instead of loading `initialDraft`: what was typed after Send is not lost.
   */
  readonly carriedFrom?: string;
  /** The draft changed (debounced; at once when it is sent or cleared). `null`: nothing to keep. */
  readonly onDraftChange?: (draft: ComposerDraft | null, threadId: string) => void;
  /** Sends. A promise keeps the button in its sending state; a rejection puts the message back. */
  readonly onSend: (message: ComposerMessage) => void | Promise<void>;
  /** The queued message that is being rewritten in the box; `null` once it is sent or let go. */
  readonly onEditingQueued?: ((queuedId: string | null) => void) | undefined;
  readonly onStop?: () => void | Promise<void>;
  /**
   * A message goes out at once even while `state` is busy (a room, where several answer):
   * Send stays Send, and the empty field still offers Stop.
   */
  readonly sendsAtOnce?: boolean;
  /** The microphone, drawn before Send. Supplied by its own feature. */
  readonly microphone?: ReactNode;
  /** While recording: replaces the whole right group (context ring, microphone, Send). */
  readonly recording?: ReactNode;
  readonly placeholder?: string;
  /** Project, workspace and base branch of a thread that has not started. */
  readonly contextStrip?: ContextStripProps;
  /**
   * A thread that has not started, in a repository: the same request on more tools.
   * `add` stands beside the model (left out once no more may be added); `row`, the tools
   * added, under the box.
   */
  readonly runs?: { readonly add: AddRun | undefined; readonly row: ReactNode };
  /**
   * A begun conversation that drives a coding tool: the pill is one calm line (attach, add, the
   * text, the model, the microphone, Send) that grows as the text does, and a quiet row stands
   * under it with where the thread runs, the access controls and the meters.
   */
  readonly place?: ComposerPlace;
  /**
   * The field row is the same in both: add, the text, the microphone, Send —
   * a capsule on one line, a rounded card once the text wraps. `card` (the
   * default) adds the foot under it, inside the same glass: the access mode,
   * the model and the context. `pill` (an agent's conversation) has no foot:
   * that screen has the model in its header.
   */
  readonly presentation?: 'card' | 'pill';
  readonly autoFocus?: boolean;
  readonly className?: string;
}

interface Picked {
  readonly file: File;
  readonly directory: boolean;
}

interface Search {
  readonly hits: readonly FileHit[];
  readonly searching: boolean;
}

const NO_SEARCH: Search = { hits: [], searching: false };
/** Results listed for one `@` query; the list scrolls past eight. */
const MAX_HITS = 50;
/** Messages this composer remembers having sent, for Up. */
const SENT_KEPT = 50;
/** A reason said in the card stays twice as long as a toast: it may be a whole sentence. */
const NOTE_LIFE = MOTION.toastLife * 2;
/** What the `+` menu asked for is done when the focus is back in the text, if that happens this soon. */
const MENU_HANDOVER_MS = 1000;
/** How long the draft rests before it is reported. */
const DRAFT_REST_MS = 300;
const NOT_RECALLING = { index: -1, stash: null, expect: null } as const;
const count = new Intl.NumberFormat();

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

function asDoc(item: string | ComposerDraft): Doc {
  return typeof item === 'string' ? textDoc(item) : fromDraft(parseDraft(item));
}

/** The files of a drop, folders marked as such; nothing for dragged text. */
function picksOf(transfer: DataTransfer): Picked[] {
  const picked: Picked[] = [];
  for (const item of transfer.items) {
    if (item.kind !== 'file') continue;
    const file = item.getAsFile();
    if (file === null) continue;
    picked.push({ file, directory: item.webkitGetAsEntry()?.isDirectory === true });
  }
  return picked;
}

function openPicker(input: RefObject<HTMLInputElement | null>): void {
  const element = input.current;
  if (element === null) return;
  // The same file can be picked twice in a row.
  element.value = '';
  element.click();
}

/**
 * The composer: an editor over a row of controls built from whatever the
 * thread's tool reports. It holds no session: lists come in through props,
 * what the person does goes out through callbacks.
 */
export function Composer(props: ComposerProps) {
  const {
    threadId,
    providers,
    providerId,
    controls,
    canSwitchProvider = false,
    state = 'idle',
    started = false,
    context,
    microphone,
    recording,
    contextStrip,
    place,
    className,
  } = props;
  const s = useStrings(composerStrings);
  const sendKey = useSetting('composer.sendKey');
  const live = useRef(props);
  live.current = props;

  const provider = providers.find((entry) => entry.id === providerId) ?? null;
  const ready = provider !== null && provider.state === 'ready';
  const busy = state === 'running' || state === 'waiting';
  const hasAttach = ready && props.attach !== undefined;
  // Every tool takes pictures and videos: as content where it looks at them, as paths elsewhere.
  const images = hasAttach;

  const core = useRef<EditorCore | null>(null);
  const editorRoot = useRef<HTMLElement | null>(null);
  const card = useRef<HTMLDivElement>(null);
  /**
   * What the box's menus open against: the card with the row under it. Below the box a menu
   * opens under that row instead of over it, so the row never has to step aside.
   */
  const whole = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const menuId = useId();

  const [blank, setBlank] = useState(true);
  const pill = props.presentation === 'pill';
  const line = !pill && place !== undefined;
  const [trigger, setTrigger] = useState<Trigger | null>(null);
  const triggerNow = useRef<Trigger | null>(null);
  const dismissed = useRef<Pick<Trigger, 'kind' | 'start'> | null>(null);
  /** The command list opened from the `+` menu, with no slash typed. */
  const [listing, setListing] = useState(false);
  const [active, setActive] = useState(0);
  const [search, setSearch] = useState<Search>(NO_SEARCH);
  const [sending, setSending] = useState(false);
  const [storing, setStoring] = useState(0);
  const [dropping, setDropping] = useState(false);
  const afterMenu = useRef<{ readonly run: () => void; readonly at: number } | null>(null);
  /** Why something was not taken: said in the card, where it happened, in as many words as it needs. */
  const [note, setNote] = useState<string | null>(null);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const say = useCallback((text: string | null): void => {
    clearTimeout(noteTimer.current);
    setNote(text);
    if (text !== null) noteTimer.current = setTimeout(() => setNote(null), NOTE_LIFE);
  }, []);
  useEffect(() => () => clearTimeout(noteTimer.current), []);

  /**
   * Each picture attached here, whole, for its large view (the chip keeps only a thumbnail): an
   * address of the file the person handed over, let go once it is sent or the box goes away.
   */
  const wholes = useRef(new Map<string, string>());
  const [viewing, setViewing] = useState<{ readonly src: string; readonly name: string } | null>(
    null,
  );
  useEffect(() => {
    const kept = wholes.current;
    return () => {
      for (const url of kept.values()) URL.revokeObjectURL(url);
      kept.clear();
    };
  }, []);

  const docNow = useRef<Doc>(EMPTY_DOC);
  /**
   * The files and pictures of the message, on their row above the text (`Attached`). They are
   * not in the editor's text: a draft, a send and Up carry them at the text's start
   * (`joinAttached`), and whatever is loaded into the box gives them back to the row
   * (`splitAttached`).
   */
  const [attached, setAttachedState] = useState<readonly ComposerChip[]>([]);
  const attachedNow = useRef<readonly ComposerChip[]>([]);
  const setAttached = useCallback((next: readonly ComposerChip[]): void => {
    attachedNow.current = next;
    setAttachedState(next);
  }, []);
  /** What was just handed over and is still being read (`Attached`), and which of it was taken back. */
  const [arrivals, setArrivals] = useState<readonly Arrival[]>([]);
  const takenBack = useRef(new Set<string>());
  /** A message taken up again: what the box gives back after it, and what its send rewrites. */
  const [edit, setEditState] = useState<DraftEdit | null>(null);
  const editNow = useRef<DraftEdit | null>(null);
  /** That message as it was put in the box, to tell whether the person changed it. */
  const taken = useRef<Doc | null>(null);
  const setEdit = useCallback((next: DraftEdit | null): void => {
    editNow.current = next;
    setEditState(next);
    live.current.onEditingQueued?.(next?.queuedId ?? null);
  }, []);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const draftDirty = useRef(false);
  const loading = useRef(false);
  const recall = useRef<{ index: number; stash: Doc | null; expect: Doc | null }>(NOT_RECALLING);
  const sent = useRef<ComposerDraft[]>([]);
  const thread = useRef(threadId);
  thread.current = threadId;

  // ----------------------------------------------------------------- drafts

  const flushDraft = useCallback((owner: string): void => {
    clearTimeout(draftTimer.current);
    if (!draftDirty.current) return;
    draftDirty.current = false;
    const doc = joinAttached(attachedNow.current, docNow.current);
    live.current.onDraftChange?.(savedDraft(doc, editNow.current), owner);
  }, []);

  /**
   * The message changed: its draft is reported once it rests. One left empty is reported at once:
   * the app closed in that moment would bring back words that were erased.
   */
  const touchDraft = useCallback((): void => {
    if (loading.current) return;
    draftDirty.current = true;
    clearTimeout(draftTimer.current);
    if (isBlankDoc(docNow.current) && attachedNow.current.length === 0) {
      flushDraft(thread.current);
      return;
    }
    draftTimer.current = setTimeout(() => flushDraft(thread.current), DRAFT_REST_MS);
  }, [flushDraft]);

  // Nor does the last word typed wait while the window goes: hidden, left or closed.
  useEffect(() => {
    const now = (): void => flushDraft(thread.current);
    window.addEventListener('blur', now);
    window.addEventListener('pagehide', now);
    document.addEventListener('visibilitychange', now);
    return () => {
      window.removeEventListener('blur', now);
      window.removeEventListener('pagehide', now);
      document.removeEventListener('visibilitychange', now);
    };
  }, [flushDraft]);

  /** The person added to the row or took from it: a draft brought back with Up is theirs now. */
  const changeAttached = useCallback(
    (next: readonly ComposerChip[]): void => {
      setAttached(next);
      recall.current = NOT_RECALLING;
      touchDraft();
    },
    [setAttached, touchDraft],
  );

  /** Puts a whole message into the box: its files and pictures in the row, the rest in the text. */
  const loadDoc = useCallback(
    (whole: Doc, editor: EditorCore | null = core.current): void => {
      const parts = splitAttached(whole);
      setAttached(parts.attached);
      editor?.reset(parts.doc);
    },
    [setAttached],
  );

  /** Everything the box holds now, its edit included. */
  const boxNow = useCallback((): ComposerDraft => {
    const doc = joinAttached(attachedNow.current, core.current?.state.doc ?? docNow.current);
    return savedDraft(doc, editNow.current) ?? toDraft(EMPTY_DOC);
  }, []);

  /** Puts a whole draft in the box, with the edit it is part of, or none. */
  const putDraft = useCallback(
    (draft: ComposerDraft | null): void => {
      setEdit(draft?.edit ?? null);
      loadDoc(fromDraft(draft));
      taken.current = null;
      recall.current = NOT_RECALLING;
      touchDraft();
    },
    [setEdit, loadDoc, touchDraft],
  );

  /** The edit is over, sent or dropped: what the box held before it comes back. */
  const dropEdit = useCallback((): void => {
    // Pictures added to the edit go with it.
    for (const chip of attachedNow.current) {
      const url = wholes.current.get(chip.id);
      if (url === undefined) continue;
      URL.revokeObjectURL(url);
      wholes.current.delete(chip.id);
    }
    putDraft(editNow.current?.kept ?? null);
    core.current?.focus();
  }, [putDraft]);

  // --------------------------------------------------------------- commands

  const allCommands = useMemo<readonly ComposerCommand[]>(() => {
    const own: ComposerCommand[] = [];
    if (hasAttach) {
      own.push({
        id: 'composer.attach',
        name: 'attach',
        source: 'app',
        title: s.attachFiles,
        // One glyph per act, wherever it is offered: files as in "+", pictures as the row's button.
        icon: 'file-plus',
        run: () => openPicker(fileInput),
      });
    }
    if (images) {
      own.push({
        id: 'composer.image',
        name: 'image',
        source: 'app',
        title: s.attachImage,
        icon: 'paperclip',
        run: () => openPicker(imageInput),
      });
    }
    return [...(props.commands ?? []), ...own];
  }, [props.commands, hasAttach, images, s]);
  const commandsNow = useRef(allCommands);
  commandsNow.current = allCommands;

  // --------------------------------------------------------------- listener

  const closeMenus = useCallback((): void => {
    if (triggerNow.current !== null) {
      triggerNow.current = null;
      setTrigger(null);
    }
    setListing(false);
  }, []);

  const listener = useMemo<CoreListener>(
    () => ({
      change(next) {
        docNow.current = next.doc;
        setBlank(isBlankDoc(next.doc));
        setListing(false);
        if (recall.current.expect !== next.doc) recall.current = NOT_RECALLING;
        touchDraft();
      },
      select(next) {
        let found = core.current?.focused === true ? findTrigger(next) : null;
        if (found?.kind === 'mention' && live.current.files === undefined) found = null;
        if (found?.kind === 'command' && commandsNow.current.length === 0) found = null;
        const closed = dismissed.current;
        if (found === null) dismissed.current = null;
        else if (closed !== null && closed.kind === found.kind && closed.start === found.start) {
          found = null;
        }
        if (sameTrigger(found, triggerNow.current)) return;
        triggerNow.current = found;
        setTrigger(found);
        setActive(0);
      },
    }),
    [touchDraft],
  );

  // The thread: load its draft; hand the last one back when leaving it.
  const shownThread = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the draft is read when the thread changes, never in between
  useEffect(() => {
    const editor = core.current;
    if (editor === null) return;
    editorRoot.current = editor.root;
    const previous = shownThread.current;
    shownThread.current = threadId;
    const change = { previous, next: threadId, carriedFrom: live.current.carriedFrom };
    if (previous !== null && onThreadChange(change) === 'keep') {
      // The thread this box's Send made: what was typed since stays, as this thread's draft.
      live.current.onDraftChange?.(null, previous);
      if (!isBlankDoc(docNow.current) || attachedNow.current.length > 0) {
        draftDirty.current = true;
        flushDraft(threadId);
      }
      return () => flushDraft(threadId);
    }
    loading.current = true;
    const draft = parseDraft(live.current.initialDraft);
    setEdit(draft?.edit ?? null);
    taken.current = null;
    loadDoc(fromDraft(draft), editor);
    loading.current = false;
    draftDirty.current = false;
    recall.current = NOT_RECALLING;
    sent.current = [];
    dismissed.current = null;
    closeMenus();
    say(null);
    // A courtesy, not a command: a field the person went to meanwhile keeps the caret.
    if (live.current.autoFocus === true && !caretIsElsewhere(editor.root)) editor.focus();
    return () => flushDraft(threadId);
  }, [threadId, ready]);

  // ------------------------------------------------------------- the @ menu

  const mentionQuery = trigger?.kind === 'mention' ? trigger.query : null;
  useEffect(() => {
    const source = live.current.files;
    if (mentionQuery === null || source === undefined) {
      setSearch(NO_SEARCH);
      return;
    }
    const abort = new AbortController();
    setSearch((before) => ({ hits: before.hits, searching: true }));
    source(mentionQuery, abort.signal).then(
      (hits) => {
        if (abort.signal.aborted) return;
        setSearch({ hits: hits.slice(0, MAX_HITS), searching: false });
        setActive(0);
      },
      () => {
        if (!abort.signal.aborted) setSearch(NO_SEARCH);
      },
    );
    return () => abort.abort();
  }, [mentionQuery]);

  const matching =
    trigger?.kind === 'command' ? filterCommands(allCommands, trigger.query) : allCommands;
  // "@" alone has asked for nothing yet: the menu opens when there are files to offer and
  // stays closed until then (also while it looks, or it would open only to close again).
  // "No files match" is said only about something that was typed.
  const nothingAsked =
    trigger?.kind === 'mention' && trigger.query === '' && search.hits.length === 0;
  const items: TriggerItems | null = nothingAsked
    ? null
    : trigger?.kind === 'mention'
      ? { kind: 'mention', hits: search.hits, searching: search.searching }
      : (trigger?.kind === 'command' && matching.length > 0) || (trigger === null && listing)
        ? { kind: 'command', commands: matching }
        : null;
  const rows = itemCount(items);
  const activeRow = rows === 0 ? -1 : Math.min(active, rows - 1);

  const dismiss = (): void => {
    const open = triggerNow.current;
    if (open !== null) dismissed.current = { kind: open.kind, start: open.start };
    closeMenus();
  };

  const accept = (index: number): void => {
    const editor = core.current;
    if (editor === null || items === null) return;
    const open = triggerNow.current;
    const at = editor.syncSelection();
    if (items.kind === 'mention') {
      const hit = items.hits[index];
      if (hit !== undefined && open !== null) editor.apply(acceptMention(at, open, hit), 'other');
      return;
    }
    const command = items.commands[index];
    if (command === undefined) return;
    if (command.source === 'tool') {
      // A tool reads its command at the start of the message.
      editor.apply(
        open !== null
          ? acceptCommandText(at, open, command)
          : replaceSelection({ doc: at.doc, sel: caret(0) }, textDoc(`/${command.name} `)),
        'other',
      );
    } else {
      if (open !== null) editor.apply(clearTrigger(at, open), 'other');
      command.run?.();
    }
    setListing(false);
  };

  // ------------------------------------------------------------ attachments

  const refuse = (reason: RefusalReason, name: string): void => {
    const tool = provider?.name ?? '';
    const why = whyNot(provider, 'images');
    const text =
      reason === 'noImages'
        ? why === null
          ? s.noImages(tool)
          : s.noImagesBecause(tool, why)
        : reason === 'tooLarge'
          ? s.tooLarge(name, megabytes(LIMITS.imageBytes))
          : reason === 'tooMany'
            ? s.tooMany(LIMITS.attachments)
            : s.noPath(name);
    say(text);
  };

  /** Lets go of the whole picture behind a chip. */
  const release = (id: string): void => {
    const url = wholes.current.get(id);
    if (url === undefined) return;
    URL.revokeObjectURL(url);
    wholes.current.delete(id);
  };

  /** A file or picture of the row taken out: by its cross, by Delete on it, or by Backspace. */
  const removeAttached = useCallback(
    (id: string): void => {
      const next = attachedNow.current.filter((chip) => chip.id !== id);
      if (next.length === attachedNow.current.length) {
        // Still being read: its tile goes now, and what is read of it is let go when it comes.
        takenBack.current.add(id);
        setArrivals((now) => now.filter((entry) => entry.id !== id));
        core.current?.focus();
        return;
      }
      changeAttached(next);
      const url = wholes.current.get(id);
      if (url !== undefined) URL.revokeObjectURL(url);
      wholes.current.delete(id);
      core.current?.focus();
    },
    [changeAttached],
  );

  const attachAll = async (picked: readonly Picked[]): Promise<void> => {
    const source: AttachSource | undefined = live.current.attach;
    const editor = core.current;
    if (source === undefined || editor === null || picked.length === 0) return;
    const owner = thread.current;
    const incoming = picked.map(({ file, directory }): Incoming & { readonly file: File } => ({
      name: file.name,
      type: file.type,
      size: file.size,
      directory,
      path: source.pathOf(file),
      file,
    }));
    const plan = planAttachments(incoming, {
      attached: attachmentCount(editor.state.doc) + attachedNow.current.length + storing,
      images: can(provider, 'images'),
    });
    const told = new Set<RefusalReason>();
    for (const { reason, name } of plan.refused) {
      if (told.has(reason)) continue;
      told.add(reason);
      refuse(reason, name);
    }
    if (plan.accepted.length === 0) return;
    // Every one has its tile at once, a picture straight from its file; then each is read, one
    // after another, and becomes a chip of the message in the place it already has.
    const coming = plan.accepted.map(({ item, kind }) => {
      const id = newChipId();
      const picture = kindOf(item) === 'image';
      if (picture) wholes.current.set(id, URL.createObjectURL(item.file));
      const arrival: Arrival = {
        id,
        owner,
        name: kind === 'image' ? pastedImageName(item.type, item.name) : item.name,
        kind: picture ? 'picture' : kind === 'video' ? 'clip' : kind === 'folder' ? kind : 'file',
        src: picture ? (wholes.current.get(id) ?? null) : null,
      };
      return { item, kind, id, arrival };
    });
    setStoring((n) => n + coming.length);
    setArrivals((now) => [...now, ...coming.map(({ arrival }) => arrival)]);
    for (const { item, kind, id, arrival } of coming) {
      let chip: ComposerChip | null = null;
      try {
        chip = await chipOf(id, item, kind, arrival.name, source);
      } catch (error) {
        say(s.imageFailed(arrival.name, messageOf(error)));
      }
      // Taken back while it was read, or the person went to another thread: it is no one's.
      const wanted = !takenBack.current.delete(id) && thread.current === owner;
      if (chip !== null && wanted) {
        // Kept for the sent message: its tile is this one, there as soon as the message is.
        const src = tileOf(chip);
        const seconds = chip.kind === 'file' ? (chip.clip?.seconds ?? null) : null;
        if (src !== null && (chip.kind === 'image' || chip.kind === 'file')) {
          keepTile(chip.path, { src, length: seconds === null ? null : clipLength(seconds) });
        }
        changeAttached([...attachedNow.current, chip]);
      } else release(id);
      setArrivals((now) => now.filter((entry) => entry.id !== id));
      setStoring((n) => n - 1);
    }
  };

  /** What one accepted file becomes; `null`, and one short line, for a picture that cannot be read. */
  const chipOf = async (
    id: string,
    item: Incoming & { readonly file: File },
    kind: IncomingKind,
    name: string,
    source: AttachSource,
  ): Promise<ComposerChip | null> => {
    // A picture too large to go as one goes as its path, and its chip still shows it.
    const thumb = kindOf(item) === 'image' ? await makeThumbnail(item.file) : null;
    if (kind === 'image') {
      if (thumb === null) {
        say(s.imageUnreadable(name));
        return null;
      }
      const stored =
        item.path === null ? await source.storeImage(item.file, name) : { path: item.path, name };
      return { kind: 'image', id, path: stored.path, name: stored.name, thumb };
    }
    const path = item.path ?? '';
    return {
      kind: 'file',
      id,
      path,
      name: baseName(path) || name,
      folder: kind === 'folder',
      // A clip: a frame of it and its length on the chip; it is sent as its path.
      ...(kind === 'video' ? { clip: await makeClipPreview(item.file) } : {}),
      ...(thumb === null ? {} : { thumb }),
    };
  };
  const attachNow = useRef(attachAll);
  attachNow.current = attachAll;
  const attachable = useRef(hasAttach);
  attachable.current = hasAttach;

  const onPicked = (input: HTMLInputElement): void => {
    const files = [...(input.files ?? [])];
    core.current?.focus();
    void attachAll(files.map((file) => ({ file, directory: false })));
  };

  const insertDoc = (incoming: Doc): void => {
    const editor = core.current;
    if (editor === null || incoming.text === '') return;
    const size = plainText(incoming).length;
    if (plainText(editor.state.doc).length + size > LIMITS.messageChars) {
      say(s.pasteTooLong(count.format(size), count.format(LIMITS.messageChars)));
      return;
    }
    if (incoming.chips.some((chip) => chip.kind === 'image') && !can(provider, 'images')) {
      refuse('noImages', '');
      return;
    }
    const total =
      attachmentCount(editor.state.doc) +
      attachedNow.current.length +
      attachmentCount(incoming) +
      storing;
    if (attachmentCount(incoming) > 0 && total > LIMITS.attachments) {
      refuse('tooMany', '');
      return;
    }
    // A copied piece that held files or pictures: they join the row, the words go to the caret.
    const parts = splitAttached(incoming);
    if (parts.attached.length > 0) changeAttached([...attachedNow.current, ...parts.attached]);
    if (parts.doc.text !== '') editor.insert(parts.doc);
  };

  const onPaste = (event: ClipboardEvent<HTMLDivElement>): void => {
    event.preventDefault();
    const data = event.clipboardData;
    const copied = data.getData(SLICE_TYPE);
    const slice = copied === '' ? null : decodeSlice(copied);
    if (slice !== null) {
      insertDoc(slice);
      return;
    }
    // A program that copies both a picture and text (a table, a formula) means the text.
    const text = data.getData('text/plain');
    if (text !== '') {
      insertDoc(pastedDoc(text));
      return;
    }
    void attachAll([...data.files].map((file) => ({ file, directory: false })));
  };

  const carriesSomething = (event: DragEvent): boolean =>
    event.dataTransfer.types.includes('Files') || event.dataTransfer.types.includes('text/plain');

  const onDragOver = (event: DragEvent<HTMLDivElement>): void => {
    if (!carriesSomething(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    if (!dropping) setDropping(true);
  };

  const onDragLeave = (event: DragEvent<HTMLDivElement>): void => {
    const to = event.relatedTarget;
    if (to instanceof Node && event.currentTarget.contains(to)) return;
    setDropping(false);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>): void => {
    if (!carriesSomething(event)) return;
    event.preventDefault();
    setDropping(false);
    const picked = picksOf(event.dataTransfer);
    core.current?.focus();
    if (picked.length > 0) {
      void attachAll(picked);
      return;
    }
    insertDoc(pastedDoc(event.dataTransfer.getData('text/plain')));
  };

  // ------------------------------------------------------------------- send

  const kind = sendKind({
    state,
    empty: blank && attached.length === 0,
    // A message that waits is rewritten where it waits: there is no joining the turn with it.
    canSteer: can(provider, 'steer') && (edit?.queuedId ?? null) === null,
    canInterrupt: can(provider, 'interrupt') && props.onStop !== undefined,
    atOnce: props.sendsAtOnce,
  });

  const putBack = (draft: ComposerDraft, error: unknown, edited: DraftEdit | null): void => {
    toast({ text: s.sendFailed(messageOf(error)), tone: 'error' });
    sent.current = sent.current.filter((entry) => entry !== draft);
    const editor = core.current;
    if (editor === null || thread.current !== threadId) return;
    if (edited !== null) {
      // It is being edited again, over what came back to the box when it was sent.
      const box = boxNow();
      const kept = isBlankDoc(box) && box.edit === undefined ? null : box;
      putDraft({ ...draft, edit: { kept, queuedId: edited.queuedId } });
      return;
    }
    const failed = splitAttached(fromDraft(draft));
    const typed = editor.state.doc;
    if (isBlankDoc(typed) && attachedNow.current.length === 0) {
      loadDoc(fromDraft(draft), editor);
      return;
    }
    // Something new was typed or attached meanwhile: the failed message goes back before it.
    if (failed.attached.length > 0) changeAttached([...failed.attached, ...attachedNow.current]);
    if (isBlankDoc(failed.doc)) return;
    editor.apply(
      replaceSelection(
        { doc: typed, sel: caret(0) },
        { text: `${failed.doc.text}\n`, chips: failed.doc.chips },
      ),
      'other',
    );
  };

  const submit = (choice: 'auto' | 'queue' | 'steer'): void => {
    const editor = core.current;
    if (editor === null || !ready || sending || storing > 0) return;
    if (kind !== 'send' && kind !== 'queue' && kind !== 'split') return;
    const doc = joinAttached(attachedNow.current, editor.state.doc);
    if (isBlankDoc(doc)) return;
    const out = toMessage(doc);
    if (out.text.length > LIMITS.messageChars) {
      say(s.messageTooLong(count.format(out.text.length), count.format(LIMITS.messageChars)));
      return;
    }
    const draft = toDraft(doc);
    // A turn that waits for an answer cannot be joined: the message waits its turn.
    const whenBusy = kind === 'queue' ? 'queue' : choice;
    sent.current = [draft, ...sent.current].slice(0, SENT_KEPT);
    say(null);
    for (const chip of doc.chips) release(chip.id);
    const edited = editNow.current;
    // An edit gives back what the box held before it; any other message leaves it empty.
    putDraft(edited?.kept ?? null);
    flushDraft(threadId);
    const model = splitControls(controls).model;
    if (provider !== null && model !== null) {
      const before = getSetting('composer.recentModels');
      const after = withRecentModel(before, provider.id, model.value);
      if (after !== before) void setSetting('composer.recentModels', after);
    }
    let result: void | Promise<void>;
    try {
      const replaces = edited?.queuedId ?? null;
      result = props.onSend({
        text: out.text,
        attachments: out.attachments,
        whenBusy,
        draft,
        ...(replaces === null ? {} : { replaces }),
      });
    } catch (error) {
      putBack(draft, error, edited);
      return;
    }
    if (result instanceof Promise) {
      setSending(true);
      result.then(
        () => setSending(false),
        (error: unknown) => {
          setSending(false);
          putBack(draft, error, edited);
        },
      );
    }
  };

  const stop = (): void => {
    const failed = (error: unknown): void => {
      toast({ text: s.stopFailed(messageOf(error)), tone: 'error' });
    };
    try {
      const result = props.onStop?.();
      if (result instanceof Promise) result.catch(failed);
    } catch (error) {
      failed(error);
    }
  };

  // ------------------------------------------------------------------- keys

  const walk = (direction: 'prev' | 'next'): void => {
    const editor = core.current;
    if (editor === null) return;
    const list = props.recall ?? sent.current;
    const at = recall.current;
    const next = recallStep(at.index, direction, list.length);
    if (next === at.index) return;
    // The box as it was, its row included, to come back to.
    const stash = at.index === -1 ? joinAttached(attachedNow.current, editor.state.doc) : at.stash;
    const item = list[next];
    const whole = next === -1 || item === undefined ? (stash ?? EMPTY_DOC) : asDoc(item);
    const { doc, attached: row } = splitAttached(whole);
    recall.current = { index: next, stash, expect: doc };
    setAttached(row);
    editor.apply({ doc, sel: caret(doc.text.length) }, 'other');
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const editor = core.current;
    if (editor === null) return;
    const composing = event.nativeEvent.isComposing || event.keyCode === 229;
    if (event.key === 'Escape' && items !== null && rows === 0 && !composing) {
      event.preventDefault();
      event.stopPropagation();
      dismiss();
      return;
    }
    // Backspace at the very start of the text takes out the last file or picture of the row above it.
    const row = attachedNow.current;
    if (
      event.key === 'Backspace' &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !event.shiftKey &&
      !composing &&
      row.length > 0
    ) {
      const at = editor.syncSelection().sel;
      const last = row[row.length - 1];
      if (isCollapsed(at) && at.focus === 0 && last !== undefined) {
        event.preventDefault();
        removeAttached(last.id);
        return;
      }
    }
    const { doc, sel } = editor.state;
    const recalling = recall.current.index >= 0;
    const arrow = event.key === 'ArrowUp' || event.key === 'ArrowDown';
    const line = recalling && arrow ? caretLine(editor.root, doc, sel.focus) : 'both';
    const intent = keyIntent(
      {
        key: event.key,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey,
        altKey: event.altKey,
        metaKey: event.metaKey,
        isComposing: event.nativeEvent.isComposing,
        keyCode: event.keyCode,
      },
      {
        sendKey,
        empty: doc.text === '' && row.length === 0,
        menuOpen: rows > 0,
        recalling,
        caretOnFirstLine: line === 'first' || line === 'both',
        caretOnLastLine: line === 'last' || line === 'both',
        foldedSelected:
          !isCollapsed(sel) &&
          selEnd(sel) - selStart(sel) === 1 &&
          chipAt(doc, selStart(sel))?.kind === 'text',
      },
    );
    if (intent === null) return;
    event.preventDefault();
    switch (intent) {
      case 'send':
        submit('auto');
        break;
      case 'newline':
        editor.type('\n');
        break;
      case 'menuNext':
        setActive(stepIndex(activeRow, 1, rows));
        break;
      case 'menuPrev':
        setActive(stepIndex(activeRow, -1, rows));
        break;
      case 'menuAccept':
        accept(activeRow);
        break;
      case 'menuClose':
        event.stopPropagation();
        dismiss();
        break;
      case 'recallPrev':
        walk('prev');
        break;
      case 'recallNext':
        walk('next');
        break;
      case 'expand': {
        const chip = chipAt(doc, selStart(sel));
        if (chip !== null) editor.expandChip(chip.id);
        break;
      }
      case 'undo':
        editor.undo();
        break;
      case 'redo':
        editor.redo();
        break;
      case 'blur':
        // A message taken up to be edited and left as it was is let go, and what the box held
        // comes back. One already changed stays: those words are let go by its cross alone.
        if (
          editNow.current !== null &&
          taken.current !== null &&
          sameDoc(taken.current, joinAttached(attachedNow.current, editor.state.doc))
        ) {
          dropEdit();
        } else editor.root.blur();
        break;
    }
  };

  // ----------------------------------------------------------------- handle

  useImperativeHandle(
    props.ref,
    (): ComposerHandle => ({
      focus: () => core.current?.focus(),
      insertText: (text) => core.current?.type(text),
      getDraft: () =>
        toDraft(joinAttached(attachedNow.current, core.current?.state.doc ?? EMPTY_DOC)),
      setDraft: (draft) => loadDoc(fromDraft(parseDraft(draft))),
      edit: (message, queuedId) => {
        const editor = core.current;
        if (editor === null) return false;
        // Asked again for the one being edited: it is in the box already.
        if (queuedId === undefined || editNow.current?.queuedId !== queuedId) {
          const doc = joinAttached(attachedNow.current, editor.state.doc);
          const touched = taken.current === null || !sameDoc(taken.current, doc);
          const checked = parseDraft(message) ?? toDraft(EMPTY_DOC);
          putDraft(beginEdit(boxNow(), touched, checked, queuedId ?? null));
          taken.current = joinAttached(attachedNow.current, editor.state.doc);
        }
        editor.focus();
        return true;
      },
      attach: (files) => {
        void attachNow.current(files.map((file) => ({ file, directory: false })));
      },
      canAttach: () => attachable.current,
      drop: (transfer) => {
        const picked = picksOf(transfer);
        if (picked.length === 0 || !attachable.current) return;
        core.current?.focus();
        void attachNow.current(picked);
      },
    }),
    [loadDoc, boxNow, putDraft],
  );

  const removeChip = useCallback((id: string) => {
    core.current?.removeChip(id);
    core.current?.focus();
  }, []);
  const expandChip = useCallback((id: string) => {
    core.current?.expandChip(id);
    core.current?.focus();
  }, []);
  // A picture pressed: shown large, whole where the file is still at hand, else its thumbnail.
  const viewChip = useCallback((id: string) => {
    const chip = attachedNow.current.find((entry) => entry.id === id);
    if (chip === undefined) return;
    const shown = pictureOf(chip);
    const src = wholes.current.get(id) ?? (shown === null ? null : wholePicture(shown));
    if (src !== null && (chip.kind === 'image' || chip.kind === 'file')) {
      setViewing({ src, name: chip.name });
    }
  }, []);
  const renderChip = useCallback(
    (chip: ComposerChip) => <ChipBody chip={chip} onRemove={removeChip} onExpand={expandChip} />,
    [removeChip, expandChip],
  );

  // ----------------------------------------------------------------- render

  const onOpenSettings = props.onOpenProviderSettings;
  const scope: ControlScope | null =
    provider === null
      ? null
      : { provider, threadId, busy, started, onControlChange: props.onControlChange };

  if (!ready || scope === null) {
    const { reason, action } = notReadyWords(provider, s);
    return (
      <div className={cx('composer', className)} data-state="blocked">
        <div className="composer-card ui-glass">
          <div className="composer-blocked" role="status">
            <span>{reason}</span>
            {onOpenSettings !== undefined && (
              // A tool the app can sign in to: Sign in runs here, its steps under this line.
              <SignInOr provider={provider}>
                <Button
                  size={28}
                  variant="outline"
                  data-control="fix"
                  onClick={() => onOpenSettings(provider?.id ?? null)}
                >
                  {action}
                </Button>
              </SignInOr>
            )}
          </div>
          <ComposerSignIn provider={provider} />
          {scope !== null && canSwitchProvider && providers.length > 1 && (
            <div className="composer-foot">
              <div className="composer-left" />
              <div className="composer-foot-end">
                <ModelControl
                  sets={splitControls(controls)}
                  level={0}
                  scope={scope}
                  providers={providers}
                  canSwitchProvider
                  onProviderChange={props.onProviderChange}
                  loadControls={props.loadControls}
                  onOpenProviderSettings={onOpenSettings}
                  text="ui"
                />
              </div>
            </div>
          )}
        </div>
        {contextStrip !== undefined && <ContextStrip {...contextStrip} />}
        {place !== undefined && <PlaceRow {...place} access={[]} scope={null} context={null} />}
      </div>
    );
  }

  const addText = (text: string): void => {
    const editor = core.current;
    if (editor === null) return;
    editor.focus();
    const before = editor.state.doc.text[editor.state.sel.focus - 1];
    editor.type(before === undefined || /\s/.test(before) ? text : ` ${text}`);
  };
  // The `+` menu hands the focus back to the text as it closes, and on the way the text loses it
  // once more. A list opened before that handover would be closed by it: it opens after.
  const whenBack = (run: () => void) => (): void => {
    afterMenu.current = { run, at: performance.now() };
  };
  const onEditorFocus = (): void => {
    const asked = afterMenu.current;
    afterMenu.current = null;
    if (asked !== null && performance.now() - asked.at < MENU_HANDOVER_MS) asked.run();
  };
  const isRecording = recording !== undefined && recording !== null && recording !== false;
  // On the line the access controls and the context ring move to the quiet row under it.
  const access = line ? splitControls(controls).access : [];
  const inPill = line ? controls.filter((control) => control.role !== 'access') : controls;

  const arriving = arrivals.filter((entry) => entry.owner === threadId);

  return (
    <div
      ref={whole}
      className={cx('composer', className)}
      data-state={sending ? 'sending' : state}
      data-presentation={pill ? 'pill' : 'card'}
      data-shape={line ? 'line' : undefined}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the card takes drops; everything a drop does is also in the + menu */}
      <div
        ref={card}
        className="composer-card ui-glass"
        data-drop={dropping ? '' : undefined}
        data-attached={attached.length > 0 || arriving.length > 0 || edit !== null ? '' : undefined}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        <Attached
          chips={attached}
          arriving={arriving}
          onRemove={removeAttached}
          onView={viewChip}
          onStopEditing={edit === null ? undefined : dropEdit}
        />
        <Editor
          ref={core}
          listener={listener}
          label={s.message}
          placeholder={props.placeholder ?? s.placeholder}
          renderChip={renderChip}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onFocus={onEditorFocus}
          onBlur={closeMenus}
          menuId={items === null ? undefined : menuId}
          activeId={activeRow < 0 ? undefined : rowId(menuId, activeRow)}
        />
        {note !== null && (
          <p className="composer-note" role="status">
            {note}
          </p>
        )}
        <ControlsRow
          scope={scope}
          controls={inPill}
          providers={providers}
          canSwitchProvider={canSwitchProvider}
          onProviderChange={props.onProviderChange}
          loadControls={props.loadControls}
          onOpenProviderSettings={onOpenSettings}
          onHandOff={props.onHandOff}
          context={line ? null : context}
          recording={isRecording}
          bare={pill}
          // On the line the model stands beside the text: its tooltip opens above the pill.
          {...(line ? { modelTipSide: 'top' as const } : {})}
          {...(props.runs === undefined ? {} : { addRun: props.runs.add })}
          onAttach={images ? () => openPicker(imageInput) : undefined}
          plus={{
            editor: editorRoot,
            anchor: card,
            onAttachFiles: hasAttach ? () => openPicker(fileInput) : undefined,
            onMention: props.files === undefined ? undefined : whenBack(() => addText('@')),
            onCommands:
              allCommands.length === 0
                ? undefined
                : whenBack(() => {
                    setActive(0);
                    setListing(true);
                  }),
          }}
          end={
            isRecording ? (
              recording
            ) : (
              <>
                {microphone}
                <SendButton
                  kind={kind}
                  stoppable={
                    (state === 'running' || state === 'waiting') &&
                    can(provider, 'interrupt') &&
                    props.onStop !== undefined
                  }
                  working={sending}
                  held={storing > 0}
                  onSend={submit}
                  onStop={stop}
                />
              </>
            )
          }
        />
      </div>
      <TriggerMenu
        id={menuId}
        anchor={card}
        items={items}
        providerId={scope.provider.id}
        active={activeRow}
        onActive={setActive}
        onAccept={accept}
        onClose={dismiss}
      />
      {props.runs?.row}
      {contextStrip !== undefined && <ContextStrip {...contextStrip} />}
      {line && place !== undefined && (
        <PlaceRow {...place} access={access} scope={scope} context={context} anchor={card} />
      )}
      {hasAttach && (
        <>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            tabIndex={-1}
            data-input="files"
            onChange={(event) => onPicked(event.currentTarget)}
          />
          <input
            ref={imageInput}
            type="file"
            multiple
            hidden
            tabIndex={-1}
            accept={MEDIA_ACCEPT}
            data-input="images"
            onChange={(event) => onPicked(event.currentTarget)}
          />
        </>
      )}
      {viewing !== null && (
        <ImageViewer
          open
          onOpenChange={(open) => {
            if (!open) setViewing(null);
          }}
          src={viewing.src}
          name={viewing.name}
        />
      )}
    </div>
  );
}
