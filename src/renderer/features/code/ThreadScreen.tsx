import {
  type KeyboardEvent,
  memo,
  type ReactElement,
  type RefObject,
  type UIEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { readAppMessage } from '../../../shared/app-message/message';
import { isBeingMade, type Suggestion } from '../../../shared/code';
import { MAX_RUNS } from '../../../shared/code-groups';
import { namedByMessage } from '../../../shared/first-line';
import { panelCallWords } from '../../../shared/panel/words';
import type {
  Attachment,
  Item,
  QueuedMessage,
  RequestAnswer,
  ToolCall,
} from '../../../shared/sessions';
import { host } from '../../lib/host';
import { useLanguage, useStrings } from '../../lib/i18n';
import { setSetting, useSetting } from '../../lib/settings';
import { useSameList, useSteadyProps } from '../../lib/steady';
import { useStore } from '../../lib/store';
import { confirm } from '../../ui/ConfirmDialog';
import { copyText } from '../../ui/CopyButton';
import { toast } from '../../ui/Toast';
import {
  type BranchOption,
  ChatDrop,
  Composer,
  type ComposerCommand,
  type ComposerDraft,
  type ComposerHandle,
  type ComposerMessage,
  type ComposerPlace,
  type ComposerProps,
  type ContextStripProps,
  type FileSearch,
  ProjectMenu,
  type ProviderPick,
} from '../composer';
import { parseDraft } from '../composer/editor/draft';
import { hostAttachSource } from '../composer/host-attach';
import { editableMessage, rewriteQueued, stillWaits } from '../composer/host-queue';
import { EnvironmentCards, useEnvironmentShown } from '../environment';
import { ContinuingLine, inOrder, moveThread, requestMove, useContinuation } from '../limits';
import { Backdrop, type BackdropZone } from '../motif/backdrop/Backdrop';
import { useBackdropSettings } from '../motif/backdrop/settings';
import { openSettings } from '../settings/dialog-store';
import {
  SidePanelFrame,
  sectionVisible,
  shell,
  usePanelOpen,
  useSectionVisible,
  useWhileVisible,
} from '../shell';
import { useFetched } from '../ship/store';
import {
  type FileRef,
  LiveTextContext,
  StatusLine,
  SubagentFrame,
  SubagentsChip,
  ThreadStage,
  type ThreadSuggestion,
  WaitingChip,
} from '../thread';
import { useMediaActions } from '../thread/media/actions';
import { resetSaid, UsageWarning, useUsage } from '../usage';
import { MicButton } from '../voice/MicButton';
import { RecorderStrip } from '../voice/RecorderStrip';
import { useDictation } from '../voice/useDictation';
import {
  addProject,
  archiveThreads,
  forkThread,
  openNew,
  openThread,
  rememberControls,
  report,
  setUnread,
  startThread,
} from './actions';
import { NextChip } from './board/NextChip';
import { startGroup } from './compare/actions';
import { runnableTools } from './compare/model';
import { RunsRow, startingValues } from './compare/RunsRow';
import { addedRuns, addRun, useAddedRuns } from './compare/store';
import { compareStrings } from './compare/strings';
import { controlsMark, loadControls, useControls } from './controls';
import { folderOf, orderedProjects, projectIdOf, titleOf } from './derive';
import { showEarlierSessions } from './EarlierSessions';
import { ThreadFind } from './find/ThreadFind';
import { folderMoves, headName, useFolderHead } from './folder-head';
import { useShownView } from './held-view';
import { imageSource } from './images';
import { withMeasuredChanges } from './item-ops';
import { currentItems, liveTextsOf, loadOlder, sendDrawn, useThreadItems } from './items';
import { useBehind } from './list/base';
import { ListRow } from './list/ListRow';
import { readDraft, showIssues, startList, useListOffer } from './list/store';
import { listStrings } from './list/strings';
import { type NextStep, nextSteps } from './next-steps';
import { PrepStatus } from './PrepStatus';
import { stepWords, useStartRows } from './PrepSteps';
import { firstMessage, itemsShown, type KeptFirst, keepFirst } from './prep';
import { PULL_NEWS } from './pull-news';
import { StartingConversation } from './StartingConversation';
import { CodeTimeline } from './services';
import {
  adopt,
  choices,
  draftOf,
  NEW_DRAFT,
  resolveChoices,
  screenControls,
  setDraft,
  setView,
  starting,
  useCodeData,
  type View,
} from './state';
import { codeStrings } from './strings';
import { StartingHeader, ThreadHeader } from './ThreadHeader';
import { showTurnChanges } from './TurnChangesDialog';
import { toolCommandRows, useToolCommands } from './tool-commands';
import { useTurnTotals } from './turns';
import { planUndo, sayUndone, undoTurn } from './undo';
import {
  activeThread,
  panel,
  registerMessageTarget,
  registerSubagentView,
  type ThreadContext,
  usePanelFill,
  usePanelHost,
} from './workbench';

const NO_ITEMS: readonly Item[] = [];
/** One U+FFFC stands for each chip in a draft's text. */
const CHIP = String.fromCharCode(0xfffc);
/** A file a card opens, in the side panel's file tab. */
const showInPanel = (path: string): boolean => panel.open({ kind: 'file', path });

const baseName = (path: string): string => path.split(/[\\/]/).pop() ?? path;

async function sendToThread(
  threadId: string,
  text: string,
  attachments: readonly Attachment[],
  whenBusy: 'auto' | 'queue' | 'steer',
): Promise<void> {
  await host.call('sessions.send', { threadId, text, attachments: [...attachments], whenBusy });
}

interface DictatingComposerProps extends Omit<ComposerProps, 'ref' | 'microphone' | 'recording'> {
  readonly handle: RefObject<ComposerHandle | null>;
}

/**
 * The composer with dictation in its two slots. The microphone is the voice
 * feature's: it is absent while dictation is off. Levels arrive many times a
 * second while recording, so only this part draws again then.
 */
const DictatingComposer = memo(function DictatingComposer({
  handle,
  ...props
}: DictatingComposerProps) {
  const dictation = useDictation({ onText: (text) => handle.current?.insertText(text) });
  return (
    <Composer
      ref={handle}
      {...props}
      microphone={<MicButton dictation={dictation} />}
      recording={dictation.active ? <RecorderStrip dictation={dictation} /> : undefined}
    />
  );
});

type Words = (typeof codeStrings)['en'];

/** Why a thread is offered on the new-thread screen: its glyph and a word, in the state's color. */
function whyOffered(
  step: Exclude<NextStep, { kind: 'review' }>,
  s: Words,
): Omit<ThreadSuggestion, 'id' | 'text'> {
  switch (step.kind) {
    case 'failed':
      return { note: s.failed, tone: 'bad', icon: 'circle-x' };
    case 'asks':
      return { note: s.needsYou, tone: 'warn', icon: 'circle-alert' };
    case 'changed':
      return { note: s.stepChanged, icon: 'file-diff' };
    case 'last':
      return { note: s.stepLast, icon: 'message-square' };
    case 'pull': {
      const { word, tone } = PULL_NEWS[step.pull];
      return { note: s[word], tone, icon: 'git-pull-request' };
    }
  }
}

/** The branch checked out in a folder, read when the thread opens and when a turn ends. */
function useFolderBranch(folder: string | null, mark: unknown): string | null {
  const [found, setFound] = useState<{ folder: string; branch: string | null } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `mark` asks for another reading
  useEffect(() => {
    if (folder === null) return;
    let live = true;
    host.call('git.status', { folder }).then(
      (status) => {
        if (live) setFound({ folder, branch: status.branch });
      },
      () => {
        if (live) setFound({ folder, branch: null });
      },
    );
    return () => {
      live = false;
    };
  }, [folder, mark]);
  return found !== null && found.folder === folder ? found.branch : null;
}

/** Where the backdrop must stay clear: the greeting, the line above the composer, the composer. */
function useClearZones(
  stage: RefObject<HTMLDivElement | null>,
  empty: boolean,
): readonly BackdropZone[] {
  const [zones, setZones] = useState<readonly BackdropZone[]>([]);
  useLayoutEffect(() => {
    const box = stage.current;
    if (box === null || !empty) return;
    const measure = (): void => {
      const origin = box.getBoundingClientRect();
      const parts = [
        box.querySelector('.th-greeting'),
        box.querySelector('.th-stage-note'),
        box.querySelector('.composer'),
      ];
      setZones(
        parts.flatMap((element) => {
          if (element === null) return [];
          const rect = element.getBoundingClientRect();
          return [
            {
              x: rect.left - origin.left,
              y: rect.top - origin.top,
              width: rect.width,
              height: rect.height,
            },
          ];
        }),
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    const composer = box.querySelector('.composer');
    if (composer !== null) observer.observe(composer);
    // The line above the composer comes and goes: the dock changes size, and everything moves.
    const dock = box.querySelector('.th-dock');
    if (dock !== null) observer.observe(dock);
    measure();
    return () => observer.disconnect();
  }, [stage, empty]);
  return zones;
}

/**
 * The thread screen: the header, the conversation and the composer of the
 * thread on screen, or the empty thread that starts the next one. It is one
 * stage for both, so the composer travels down on the first message.
 */
export const ThreadScreen = memo(function ThreadScreen() {
  // Nothing is drawn before the first reading: the thread that was open, its draft and the
  // projects arrive together, and the composer reads its draft once. A thread comes with its
  // conversation: until it is read, what is on screen stays (`held-view.ts`).
  const ready = useCodeData().ready;
  const current = useShownView();
  return ready && current !== null ? <Screen current={current} /> : <div className="code-main" />;
});

function Screen({ current }: { readonly current: View }) {
  const s = useStrings(codeStrings);
  const language = useLanguage();
  const runWords = useStrings(compareStrings);
  const data = useCodeData();
  // Only the new thread's screen draws differently behind another section (its background rests,
  // and what it offers is asked for again on return): a conversation is not drawn again for it.
  const visible = useSectionVisible('code', current.kind !== 'thread');
  const chosen = useStore(choices);
  const lastProject = useSetting('code.lastProject');
  const lastProvider = useSetting('code.lastProvider');
  const lastControls = useSetting('code.lastControls');
  const backdrop = useBackdropSettings();
  const PanelHost = usePanelHost();

  const threadId = current.kind === 'thread' ? current.threadId : null;
  // The draft this thread was just made from by a Send: the box keeps what was typed since.
  const carriedFrom = current.kind === 'thread' ? current.from : undefined;
  // A terminal of the side panel may take the whole area; the conversation stays mounted under it.
  const filled = usePanelFill(threadId);
  const thread = threadId === null ? undefined : data.threads.get(threadId);
  const workspace = thread === undefined ? undefined : data.workspaces.get(thread.id);
  const key = thread?.id ?? NEW_DRAFT;
  // From Send until the host made the thread, its first message is drawn in the thread's place.
  const begun = useStore(starting);
  const early = current.kind === 'new' && begun?.threadId === null ? begun : null;
  const empty = thread === undefined && early === null;
  const loaded = useThreadItems(thread?.id ?? null);

  // A thread that no longer exists leaves the screen.
  useEffect(() => {
    if (data.ready && threadId !== null && thread === undefined) setView(null);
  }, [data.ready, threadId, thread]);

  const resolved = useMemo(
    () => resolveChoices(data, chosen, lastProject, lastProvider),
    [data, chosen, lastProject, lastProvider],
  );
  const provider =
    thread === undefined
      ? resolved.provider
      : (data.providers.find((entry) => entry.id === thread.providerId) ?? null);
  const folder =
    thread === undefined ? (resolved.project?.path ?? null) : folderOf(thread, workspace);
  // One request on several tools: a new thread in a project that is a Git repository.
  const canRunSeveral =
    empty && resolved.project !== null && resolved.canWorktree && !resolved.reading;
  const added = useAddedRuns();
  const several = canRunSeveral && added.length > 0;
  // …or one thread for each task of a list. The two do not mix.
  const listOn = useListOffer().on && canRunSeveral && !several;
  const usage = useUsage();
  const runTools = useMemo(
    () => runnableTools(data.providers, usage.limits),
    [data.providers, usage.limits],
  );
  // The project on screen, for the fetch in the background.
  useFetched(
    thread === undefined
      ? resolved.canWorktree
        ? (resolved.project?.path ?? null)
        : null
      : workspace?.repository === true
        ? folder
        : null,
  );
  const preparing = workspace !== undefined && isBeingMade(workspace);
  const undecided = workspace?.state === 'failed';

  // ------------------------------------------------------------ controls

  // A value the person just chose shows at once; the host's answer replaces it.
  const [picked, setPicked] = useState<{ key: string; values: Record<string, string> }>({
    key,
    values: {},
  });
  const threadControls = thread?.controls;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the host's values arriving is what ends the wait
  useEffect(() => {
    setPicked({ key, values: {} });
  }, [key, threadControls]);
  const remembered = provider === null ? undefined : lastControls[provider.id];
  const values = useMemo(
    () =>
      thread === undefined
        ? (chosen.controls ?? remembered ?? {})
        : { ...thread.controls, ...(picked.key === key ? picked.values : {}) },
    [thread, chosen.controls, remembered, picked, key],
  );
  const controls = useControls(provider?.id ?? null, values, controlsMark(provider, thread));
  // What the composer shows is what a new thread starts with, value by value.
  const shown = useMemo(() => {
    const all: Record<string, string> = { ...values };
    for (const control of controls) all[control.id] = control.value;
    return all;
  }, [values, controls]);
  const onControlChange = (controlId: string, value: string): void => {
    if (thread === undefined) {
      choices.set((now) => ({ ...now, controls: { ...values, [controlId]: value } }));
      return;
    }
    rememberControls(thread.providerId, { [controlId]: value });
    setPicked((now) => ({
      key,
      values: { ...(now.key === key ? now.values : {}), [controlId]: value },
    }));
    // Another model goes on in the same thread, which says so in one quiet line, as a change of
    // tool does. Changes reach the host in the order they were made (a model, then its effort).
    const model = controls.find((control) => control.id === controlId)?.role === 'model';
    const change = model
      ? () => requestMove(thread.id, thread.providerId, value)
      : () =>
          inOrder(thread.id, () =>
            host.call('sessions.updateThread', {
              id: thread.id,
              controls: { [controlId]: value },
              title: null,
              cwd: null,
              archived: null,
              unread: null,
            }),
          );
    change().catch((error: unknown) => {
      setPicked({ key, values: {} });
      report(error);
    });
  };

  // The same controls are reachable from the command palette.
  const changeControl = useRef(onControlChange);
  changeControl.current = onControlChange;
  useEffect(() => {
    screenControls.set({
      controls,
      change: (controlId, value) => changeControl.current(controlId, value),
    });
    return () => screenControls.set(null);
  }, [controls]);

  // ------------------------------------------------------------ composer

  const composer = useRef<ComposerHandle>(null);
  const background = useRef(false);
  const [hasText, setHasText] = useState(false);
  useEffect(() => {
    setHasText(draftOf(key) !== undefined);
    readDraft(empty ? (parseDraft(draftOf(key)) ?? null) : null);
  }, [key, empty]);
  // The sub-agent shown in the thread's place, per thread: another thread opens on its own chat.
  const [agentView, setAgentView] = useState<{ key: string; id: string } | null>(null);
  const agentOpen = agentView !== null && agentView.key === key ? agentView.id : null;
  const openAgent = useCallback((id: string) => setAgentView({ key, id }), [key]);
  const closeAgent = useCallback(() => setAgentView(null), []);
  // The side panel's Environment opens a sub-agent the same way the chip does.
  const agentThread = thread?.id ?? null;
  useEffect(
    () => (agentThread === null ? undefined : registerSubagentView(agentThread, openAgent)),
    [agentThread, openAgent],
  );

  const onSend = async (message: ComposerMessage): Promise<void> => {
    // What is sent goes to the main chat: it is shown there.
    setAgentView(null);
    if (thread === undefined) {
      const quiet = background.current;
      background.current = false;
      const first = { text: message.text, attachments: message.attachments };
      if (listOn) {
        await startList(first, shown, quiet);
        return;
      }
      // Tools added under the box: the same request on each, side by side.
      if (canRunSeveral && addedRuns.get().length > 0) {
        await startGroup(first, shown, addedRuns.get());
        return;
      }
      await startThread(first, shown, quiet);
      return;
    }
    // An edit of a message that waits rewrites it there. One that went out meanwhile is past
    // rewriting: the words go as a message of their own.
    const { replaces } = message;
    if (replaces !== undefined) {
      const { text, attachments } = message;
      const rewritten = preparing
        ? await stillWaits(
            host.call('code.editLater', { threadId: thread.id, id: replaces, text, attachments }),
          )
        : await rewriteQueued(thread.id, replaces, message);
      if (rewritten) return;
    }
    if (preparing) {
      // Written while the copy is being made: it waits its turn behind the first message.
      const later = { threadId: thread.id, text: message.text, attachments: message.attachments };
      await host.call('code.sendLater', later);
      return;
    }
    if (undecided) throw new Error(s.chooseWorkspaceFirst);
    // At rest, the message is in the conversation and work is under way in the next frame: the
    // person never looks at an emptied box while the host gets to it.
    await sendDrawn(thread.id, message, !busy && thread.queued.length === 0, (ids) =>
      host.call('sessions.send', {
        threadId: thread.id,
        text: message.text,
        attachments: [...message.attachments],
        whenBusy: message.whenBusy,
        ...ids,
      }),
    );
  };

  const onStop = async (): Promise<void> => {
    if (thread === undefined) return;
    if (preparing)
      await host.call('code.stopPreparation', { threadId: thread.id, startNow: false });
    else await host.call('sessions.interrupt', { threadId: thread.id });
  };

  // The pencils of the queue and of the sent messages: the box takes the message up as it was
  // written. They are there while the box is, which a tool that is not ready takes away.
  const canEdit = provider?.state === 'ready';
  const [editing, setEditing] = useState<string | null>(null);
  const editQueued = (queued: QueuedMessage): void => {
    if (thread === undefined) return;
    composer.current?.edit(editableMessage(thread.id, queued), queued.id);
  };

  const files = useMemo<FileSearch | undefined>(() => {
    if (folder === null) return undefined;
    return async (query, signal) => {
      const found = await host.call('files.search', {
        root: folder,
        query,
        limit: 50,
        token: `mention:${key}`,
      });
      if (signal.aborted || found.cancelled) return [];
      return found.results.map((result) => ({
        path: result.path,
        name: baseName(result.path),
        folder: false,
      }));
    };
  }, [folder, key]);

  const canFork =
    thread !== undefined &&
    provider?.capabilities.includes('fork') === true &&
    workspace?.state !== 'preparing' &&
    workspace?.state !== 'failed';
  const toolCommands = useToolCommands(provider?.id ?? null, thread?.id ?? null);
  // The tool's own earlier sessions in this project: offered where the tool lists them and its
  // resume continues them, in a project (a thread without one has no folder of its own to ask).
  const earlierProject =
    thread === undefined ? (resolved.project?.id ?? null) : projectIdOf(thread, workspace);
  const earlierFolder =
    earlierProject === null
      ? null
      : (data.projects.find((project) => project.id === earlierProject && project.exists)?.path ??
        null);
  const earlierTool =
    provider !== null &&
    provider.state === 'ready' &&
    provider.listsSessions === true &&
    provider.capabilities.includes('resume')
      ? provider.id
      : null;
  const threadHere = thread?.id ?? null;
  const commands = useMemo<readonly ComposerCommand[]>(() => {
    // The tool's own commands first, as it reported them; then the app's. A new thread that
    // has not started offers no New thread: it is one already.
    const list: ComposerCommand[] = [...toolCommandRows(toolCommands)];
    if (earlierTool !== null && earlierProject !== null && earlierFolder !== null) {
      list.push({
        id: 'code.earlier',
        name: 'resume',
        source: 'app',
        title: s.earlierSessions,
        icon: 'history',
        run: () =>
          showEarlierSessions({
            providerId: earlierTool,
            projectId: earlierProject,
            cwd: earlierFolder,
          }),
      });
    }
    if (threadHere !== null) {
      const id = threadHere;
      list.push({
        id: 'code.new',
        name: 'new',
        source: 'app',
        title: s.newThread,
        icon: 'square-pen',
        run: () => openNew(),
      });
      if (canFork) {
        list.push({
          id: 'code.fork',
          name: 'fork',
          source: 'app',
          title: s.forkThread,
          icon: 'git-fork',
          run: () => void forkThread(id),
        });
      }
      list.push({
        id: 'code.archive',
        name: 'archive',
        source: 'app',
        title: s.archiveThread,
        icon: 'archive',
        run: () => void archiveThreads([id], true),
      });
    }
    return list;
  }, [threadHere, canFork, s, toolCommands, earlierTool, earlierProject, earlierFolder]);

  const recall = useSameList(
    useMemo(
      () =>
        loaded.items
          // The person's own words come back into the box, never a message the app wrote.
          .filter((item) => item.kind === 'user' && readAppMessage(item.text) === null)
          .map((item) => (item.kind === 'user' ? item.text : ''))
          .reverse(),
      [loaded.items],
    ),
  );

  // ---------------------------------------------------------------- seam

  // Four facts make the context: it is a new one only when one of them changes.
  const contextId = thread?.id ?? null;
  const contextProject = thread === undefined ? null : projectIdOf(thread, workspace);
  const repository = workspace?.repository ?? false;
  const context = useMemo<ThreadContext | null>(
    () =>
      contextId === null
        ? null
        : { threadId: contextId, cwd: folder, projectId: contextProject, repository },
    [contextId, folder, contextProject, repository],
  );
  useEffect(() => {
    activeThread.set(context);
  }, [context]);
  useEffect(() => () => activeThread.set(null), []);

  const live = useRef({ thread, workspace, shown, canRunSeveral });
  live.current = { thread, workspace, shown, canRunSeveral };

  useEffect(
    () =>
      registerMessageTarget(key, {
        add: (attachment) => {
          const handle = composer.current;
          if (handle === null) return;
          const draft = handle.getDraft();
          const id = `seam-${Date.now().toString(36)}-${draft.chips.length}`;
          // Picked lines, with or without a note, are a note chip: written around, sent as lines.
          const chip =
            attachment.kind === 'selection'
              ? ({ kind: 'note', id, selection: attachment } as const)
              : attachment.kind === 'image'
                ? ({
                    kind: 'image',
                    id,
                    path: attachment.path,
                    name: attachment.name,
                    thumb: null,
                  } as const)
                : ({
                    kind: 'file',
                    id,
                    path: attachment.path,
                    name: attachment.name,
                    folder: false,
                  } as const);
          const next: ComposerDraft = {
            text: `${draft.text}${draft.text === '' || /\s$/.test(draft.text) ? '' : ' '}${CHIP} `,
            chips: [...draft.chips, chip],
          };
          handle.setDraft(next);
          handle.focus();
        },
        insertText: (text) => composer.current?.insertText(text),
        send: (text) => {
          const now = live.current;
          const work: Promise<unknown> =
            now.thread !== undefined
              ? sendToThread(now.thread.id, text, [], 'queue')
              : now.canRunSeveral && addedRuns.get().length > 0
                ? startGroup({ text, attachments: [] }, now.shown, addedRuns.get())
                : startThread({ text, attachments: [] }, now.shown, false);
          work.catch(report);
        },
        focus: () => composer.current?.focus(),
      }),
    [key],
  );

  // -------------------------------------------------------------- unread

  // Opening a thread reads it; so does a turn that ends while the thread is on screen.
  const threadUnread = thread?.unread === true;
  const busy = thread?.state === 'running' || thread?.state === 'waiting';
  const seen = useRef<{ id: string | null; busy: boolean; visible: boolean }>({
    id: null,
    busy: false,
    visible: false,
  });
  useWhileVisible('code', () => {
    const before = seen.current;
    const id = thread?.id ?? null;
    seen.current = { id, busy, visible: true };
    const opened = before.id !== id || !before.visible;
    const ended = before.id === id && before.busy && !busy;
    if (id !== null && threadUnread && (opened || ended)) void setUnread(id, false);
    return () => {
      if (!sectionVisible('code')) seen.current = { ...seen.current, visible: false };
    };
  }, [thread?.id, threadUnread, busy]);

  // ------------------------------------------------------- the timeline

  const lastFirst = useRef<KeptFirst | null>(null);
  const listed = useMemo(() => {
    if (thread === undefined) return NO_ITEMS;
    // The first message, while the conversation does not have it: it waits for the worktree, or
    // the thread was just made here and is still read. It is shown where it will be.
    const first = firstMessage(thread, workspace, begun);
    lastFirst.current = keepFirst(lastFirst.current, thread.id, loaded.items, first);
    return itemsShown(loaded.items, lastFirst.current?.item ?? null);
  }, [thread, workspace, loaded.items, begun]);
  // Its conversation has it: what was kept to draw it before is let go.
  const has =
    begun !== null &&
    begun.threadId === thread?.id &&
    loaded.items.some((item) => item.id === begun.ids.itemId);
  useEffect(() => {
    if (has) starting.set(null);
  }, [has]);
  // The line that closes a turn counts what changed on disk during it, where that was measured.
  const turnTotals = useTurnTotals(thread?.id ?? null);
  const items = useMemo(() => withMeasuredChanges(listed, turnTotals), [listed, turnTotals]);

  // From Send until the tool answers, the row under the first message lists the start's steps.
  const startRows = useStartRows(thread, workspace, items, busy);
  const environmentShown = useEnvironmentShown();
  // A folder that was gone is made again inside the turn: its working line says so meanwhile.
  const making =
    workspace?.state === 'ready' && workspace.step !== null
      ? stepWords(s, workspace.step, provider?.name ?? '', false)
      : null;

  // The reset a notice of the last turn writes: the usage chip beside the pill does not repeat it.
  const said = useMemo(() => resetSaid(items), [items]);

  const lastTurnId = useMemo(() => {
    for (let at = items.length - 1; at >= 0; at--) {
      const turnId = items[at]?.turnId;
      if (turnId !== null && turnId !== undefined) return turnId;
    }
    return null;
  }, [items]);
  // The whole thread is forked: only its end is a place to fork from. A new answer is a new
  // function, so a footer drawn while the turn still ran is drawn again once it is over.
  const forkableTurn = useCallback(
    (turnId: string) => turnId === lastTurnId && !busy,
    [lastTurnId, busy],
  );

  const openFile = async (file: FileRef, turn?: { turnId: string | null }): Promise<void> => {
    const base = live.current.workspace?.folder ?? live.current.thread?.cwd ?? '';
    const found = await host.call('files.resolve', { base, path: file.path }).catch(() => null);
    if (found === null) {
      toast(s.fileNotFound(file.path));
      return;
    }
    const line = file.line ?? found.line;
    const column = file.column ?? found.column;
    const where = {
      path: found.entry.path,
      ...(line === null ? {} : { line }),
      ...(column === null ? {} : { column }),
    };
    if (turn !== undefined && turn.turnId !== null) {
      if (panel.open({ kind: 'changes', scope: 'turn', turnId: turn.turnId, path: where.path })) {
        return;
      }
    } else if (panel.open({ kind: 'file', ...where })) {
      return;
    }
    host.call('files.open', where).catch(report);
  };

  const userItemOf = (turnId: string): Extract<Item, { kind: 'user' }> | undefined => {
    if (thread === undefined) return undefined;
    for (const item of currentItems(thread.id)) {
      if (item.kind === 'user' && item.turnId === turnId) return item;
    }
    return undefined;
  };

  /** After a message went back to the composer: the files changed since it can go back too. */
  const offerRestore = async (id: string, fromTurn: string): Promise<void> => {
    const turns = await host.call('code.turns', { threadId: id });
    const from = turns.find((turn) => turn.turnId === fromTurn);
    if (from === undefined || from.after === null) return;
    // Counted as the restore will do it now: each file once, and none discarded since.
    const asked = { threadId: id, turnId: fromTurn, since: true };
    const planned = await planUndo(asked);
    const count = planned.restored.length + planned.removed.length;
    if (count === 0) return;
    // Reading the folder took its time: the message was sent meanwhile, or another thread is open.
    const now = live.current.thread;
    if (now?.id !== id || now.state === 'running' || now.state === 'waiting') return;
    const restore = await confirm({
      title: s.restoreFilesTitle,
      body: s.restoreFilesBody(count),
      confirmLabel: s.restoreFiles,
      cancelLabel: s.keepFiles,
    });
    if (!restore) return;
    sayUndone(id, await undoTurn(asked));
  };

  // Answered here: the next thread that waits is offered above the box, until this one is left.
  const [answeredIn, setAnsweredIn] = useState<string | null>(null);
  useEffect(() => setAnsweredIn((id) => (id === key ? id : null)), [key]);

  const media = useMediaActions(thread?.id ?? null, showInPanel);
  const timeline =
    thread === undefined
      ? null
      : {
          ...media,
          // The side panel's page tools say what they did in words, never their identifier.
          toolWords: (tool: ToolCall) =>
            panelCallWords(
              tool.name,
              tool.detail?.type === 'generic' ? tool.detail.input : null,
              language,
            ),
          onOpenLink: (url: string) => {
            if (!panel.open({ kind: 'browser', url })) window.open(url, '_blank', 'noopener');
          },
          onOpenFile: (file: FileRef) => void openFile(file),
          // Outside a repository there is nothing to compare: the count stays plain text.
          ...(repository
            ? {
                onOpenChanges: (turnId: string) => {
                  if (!panel.open({ kind: 'changes', scope: 'turn', turnId })) {
                    showTurnChanges(thread.id, turnId);
                  }
                },
              }
            : {}),
          onOpenEdit: (itemId: string, path: string) => {
            const item = currentItems(thread.id).find((entry) => entry.id === itemId);
            void openFile({ path, line: null, column: null }, { turnId: item?.turnId ?? null });
          },
          onAnswer: (requestId: string, answer: RequestAnswer, via: 'press' | 'key') => {
            host
              .call('sessions.answer', { threadId: thread.id, requestId, answer, via })
              .then(() => setAnsweredIn(thread.id), report);
          },
          onSettleLapsed: (
            requestId: string,
            act: 'answer' | 'askAgain' | 'dismiss',
            answer: RequestAnswer | null,
            via: 'press' | 'key',
          ) => {
            host
              .call('sessions.settleLapsed', { threadId: thread.id, requestId, act, answer, via })
              .catch(report);
          },
          onRetry: (turnId: string) => {
            const message = userItemOf(turnId);
            if (message === undefined) return;
            sendToThread(thread.id, message.text, message.attachments, 'auto').catch(report);
          },
          ...(canFork
            ? {
                onFork: () => void forkThread(thread.id),
                canFork: forkableTurn,
              }
            : {}),
          onOpenAgent: openAgent,
          ...(canEdit
            ? {
                onEditMessage: (itemId: string) => {
                  const item = currentItems(thread.id).find((entry) => entry.id === itemId);
                  if (item === undefined || item.kind !== 'user') return;
                  if (composer.current?.edit(editableMessage(thread.id, item)) !== true) return;
                  const turnId = item.turnId;
                  if (turnId !== null && !busy && workspace?.repository === true) {
                    offerRestore(thread.id, turnId).catch(report);
                  }
                },
              }
            : {}),
          onOpenPullRequest: () => void panel.open({ kind: 'pull-request' }),
          onNoticeAction: (_itemId: string, action: { readonly command: string }) => {
            if (panel.open({ kind: 'terminal', command: action.command })) return;
            void copyText(action.command).then((copied) => {
              if (copied) toast(s.commandCopied);
            });
          },
          loadOutput: async (itemId: string) =>
            (await host.call('sessions.toolOutput', { threadId: thread.id, itemId }))?.text ?? null,
          imageSrc: (path: string) =>
            imageSource(live.current.workspace?.folder ?? live.current.thread?.cwd ?? null, path),
        };

  const [scrolled, setScrolled] = useState(false);
  const onScroll = (event: UIEvent<HTMLDivElement>): void => {
    const target = event.target as HTMLElement;
    if (target.classList.contains('th-scroll')) setScrolled(target.scrollTop > 0);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: another thread starts unscrolled
  useEffect(() => setScrolled(false), [key]);

  const branch = useFolderBranch(
    thread !== undefined && workspace?.repository === true && workspace.branch === null
      ? workspace.folder
      : null,
    busy,
  );

  // ----------------------------------------------------- the new thread

  const stage = useRef<HTMLDivElement>(null);
  const zones = useClearZones(stage, empty);
  const project = resolved.project;
  const [suggested, setSuggested] = useState<{
    projectId: string;
    list: readonly Suggestion[];
  } | null>(null);
  const projectId = project?.id ?? null;
  useEffect(() => {
    if (!empty || projectId === null || !visible) return;
    let fresh = true;
    const read = (): void => {
      host.call('code.suggestions', { projectId }).then(
        (list) => {
          if (fresh) setSuggested({ projectId, list });
        },
        () => undefined,
      );
    };
    read();
    // The person changes files outside the app too: read again as they come back to it.
    window.addEventListener('focus', read);
    return () => {
      fresh = false;
      window.removeEventListener('focus', read);
    };
  }, [empty, projectId, visible]);

  // A new thread set to start in a new worktree has one made ahead, so Send
  // does not wait for it. Choosing another project or the project folder lets
  // the one asked for go; a thread on screen changes nothing.
  const spareWanted =
    empty && project !== null && resolved.canWorktree && resolved.workspace === 'worktree';
  const spareBase = resolved.baseRef;
  // With no base chosen the copy starts from what the folder shows: when that moves, so does the spare.
  const folderHead = useFolderHead(
    empty && resolved.canWorktree ? (project?.path ?? null) : null,
    visible,
  );
  const spareMoves = spareBase === null ? folderMoves(project?.path ?? null) : 0;
  const spareOf = useRef<string | null>(null);
  const startedCount = data.threads.size;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a thread started from here took the spare: one more is asked for
  useEffect(() => {
    if (!empty || !visible || resolved.reading) return;
    const asked = spareOf.current;
    if (asked !== null && (asked !== projectId || !spareWanted)) {
      spareOf.current = null;
      host.call('code.releaseSpare', { projectId: asked }).catch(() => undefined);
    }
    if (spareWanted && projectId !== null) {
      spareOf.current = projectId;
      host.call('code.prepareSpare', { projectId, baseRef: spareBase }).catch(() => undefined);
    }
  }, [
    empty,
    visible,
    resolved.reading,
    projectId,
    spareWanted,
    spareBase,
    spareMoves,
    startedCount,
  ]);

  const suggestions = useMemo<readonly ThreadSuggestion[]>(() => {
    if (project === null) return [];
    const read = suggested !== null && suggested.projectId === project.id ? suggested.list : [];
    return nextSteps(data, project.id, read).map((step): ThreadSuggestion => {
      if (step.kind === 'review') {
        return { id: 'review', text: s.reviewChanges(project.name), icon: 'file-diff' };
      }
      const opened = data.threads.get(step.threadId);
      return {
        id: `continue:${step.threadId}`,
        text:
          opened === undefined
            ? s.newThread
            : titleOf(opened, data.workspaces.get(step.threadId), s.newThread),
        ...whyOffered(step, s),
      };
    });
  }, [suggested, project, s, data]);

  const onSuggestion = (suggestion: ThreadSuggestion): void => {
    const [kind, id] = suggestion.id.split(':');
    if (kind === 'continue' && id !== undefined) {
      openThread(id);
    } else if (kind === 'review' && project !== null) {
      if (provider === null || provider.state !== 'ready') {
        toast(s.noTool);
        return;
      }
      // A review reads the project folder as it is: it never starts in a fresh worktree.
      host
        .call('code.startThread', {
          projectId: project.id,
          workspace: 'root',
          baseRef: null,
          providerId: provider.id,
          controls: shown,
          firstMessage: s.reviewPrompt,
          attachments: [],
        })
        .then((started) => {
          // Known here before its events arrive, so the screen can open it at once.
          adopt(started.thread, started.workspace);
          setView(started.thread.id);
        }, report);
    }
  };

  const l = useStrings(listStrings);
  // The branch the next thread starts from, against its copy on the remote.
  const behind = useBehind(
    empty && resolved.canWorktree ? project : null,
    resolved.workspace === 'worktree' || several || listOn ? resolved.baseRef : null,
    visible,
  );
  const strip = useMemo<ContextStripProps | undefined>(() => {
    if (!empty) return undefined;
    const update = (settings: { defaultWorkspace?: 'root' | 'worktree'; baseBranch?: string }) => {
      if (project === null) return;
      host.call('projects.updateSettings', { id: project.id, settings }).catch(report);
    };
    return {
      reading: resolved.reading,
      project: {
        value: project?.id ?? null,
        options: orderedProjects(data.projects)
          .filter((entry) => entry.exists)
          .map((entry) => ({ id: entry.id, name: entry.name, path: entry.path })),
        onChange: (id) => {
          choices.set((now) => ({ ...now, projectId: id }));
          void setSetting('code.lastProject', id);
        },
        onAdd: () => void addProject(),
      },
      // Several runs each take a worktree of their own: there is nothing to choose there.
      ...(behind === undefined ? {} : { behind }),
      ...(project !== null && project.git.repo !== null
        ? {
            issues: {
              label: l.issues,
              onOpen: () =>
                showIssues({
                  projectId: project.id,
                  project: project.name,
                  controls: live.current.shown,
                }),
            },
          }
        : {}),
      ...(project !== null && resolved.canWorktree && !several && !listOn
        ? {
            workspace: {
              value: resolved.workspace,
              onChange: (value: 'root' | 'worktree') => update({ defaultWorkspace: value }),
            },
          }
        : {}),
      // With no base chosen it names what the folder shows, once that was read: never a guess.
      ...(project !== null &&
      resolved.canWorktree &&
      (resolved.workspace === 'worktree' || several || listOn) &&
      (resolved.baseRef !== null || folderHead !== undefined)
        ? {
            branch: {
              value: resolved.baseRef ?? headName(folderHead ?? null) ?? project.git.defaultBranch,
              options: async (): Promise<readonly BranchOption[]> => {
                const list = await host.call('git.branches', { folder: project.path });
                const names = new Set<string>();
                for (const entry of list.branches) {
                  const name =
                    entry.kind === 'remote' && entry.remote !== null
                      ? entry.name.slice(entry.remote.length + 1)
                      : entry.name;
                  if (name !== '' && name !== 'HEAD') names.add(name);
                }
                return [...names].map((name) => ({ name, isDefault: name === list.defaultBranch }));
              },
              onChange: (name: string) => update({ baseBranch: name }),
            },
          }
        : {}),
    };
  }, [empty, project, resolved, data.projects, several, listOn, folderHead, behind, l]);

  // -------------------------------------------------------------- render

  const hasPanel = PanelHost !== null && context !== null;
  const panelOpen = usePanelOpen();
  // A begun conversation: the quiet row under its line says where it runs.
  const place = ((): ComposerPlace | undefined => {
    if (early !== null) {
      const { project: owner } = resolved;
      const at = owner === null ? null : { name: owner.name, folder: owner.path };
      return { project: at, branch: null };
    }
    if (thread === undefined) return undefined;
    const projectId =
      workspace?.projectId ?? (thread.scope.kind === 'project' ? thread.scope.projectId : null);
    const owner =
      projectId === null ? undefined : data.projects.find((entry) => entry.id === projectId);
    const branchName = workspace?.branch ?? branch;
    return {
      project: owner === undefined ? null : { name: owner.name, folder: folder ?? owner.path },
      branch:
        branchName === null ? null : { name: branchName, worktree: workspace?.kind === 'worktree' },
      ...(folder === null
        ? {}
        : {
            onOpenFolder: () => {
              host.call('files.openDefault', { path: folder }).catch(report);
            },
          }),
      ...(hasPanel ? { onTogglePanel: () => shell.togglePanel(), panelOpen } : {}),
    };
  })();
  const state = thread?.state ?? 'idle';
  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>): void => {
    // Ctrl+Enter on the empty thread starts it and stays here for the next one.
    if (event.key === 'Enter') background.current = empty && (event.ctrlKey || event.metaKey);
  };

  // The box under the conversation. The screen is drawn each time the thread says something (it
  // began, it named itself, it ended); the box only when something it shows is another.
  const box = useSteadyProps<DictatingComposerProps>({
    handle: composer,
    threadId: key,
    providers: data.providers,
    providerId: provider?.id ?? null,
    controls,
    onControlChange,
    canSwitchProvider: empty,
    onProviderChange: ({ providerId, modelId }) => {
      loadControls(providerId).then((list) => {
        const model = list.find((control) => control.role === 'model');
        choices.set((now) => ({
          ...now,
          providerId,
          controls: {
            ...lastControls[providerId],
            ...(model === undefined ? {} : { [model.id]: modelId }),
          },
        }));
      }, report);
    },
    loadControls,
    ...(thread === undefined
      ? {}
      : {
          // Another tool's model: the same thread goes on there, in place. While a
          // turn runs, it finishes first and the thread's line says so.
          onHandOff: ({ providerId, modelId }: ProviderPick) => {
            void moveThread(thread.id, providerId, modelId);
          },
        }),
    onOpenProviderSettings: () => openSettings('accounts'),
    state: preparing ? 'running' : state,
    started: early !== null || (thread !== undefined && items.length > 0),
    context: thread?.context ?? null,
    ...(files === undefined ? {} : { files }),
    commands,
    attach: hostAttachSource,
    recall,
    initialDraft: draftOf(key),
    ...(carriedFrom === undefined ? {} : { carriedFrom }),
    onDraftChange: (draft, owner) => {
      setDraft(owner, draft);
      // An edit left empty still has something to give back, and nothing to send.
      if (owner === key) setHasText(draft !== null && draft.text !== '');
      if (owner === key && empty) readDraft(draft);
    },
    onSend,
    onStop,
    onEditingQueued: setEditing,
    ...(strip === undefined ? {} : { contextStrip: strip }),
    ...(place === undefined ? {} : { place }),
    ...(canRunSeveral
      ? {
          runs: {
            add:
              !listOn && added.length < MAX_RUNS - 1
                ? {
                    label: runWords.addRun,
                    tools: runTools,
                    onAdd: ({ providerId, modelId }: ProviderPick) => {
                      startingValues(providerId, modelId).then(
                        (values) => addRun(providerId, values),
                        report,
                      );
                    },
                  }
                : undefined,
            row: (
              <>
                {!several && <ListRow />}
                <RunsRow
                  runs={added}
                  tools={runTools}
                  providers={data.providers}
                  onError={report}
                />
              </>
            ),
          },
        }
      : {}),
    autoFocus: true,
  });

  return (
    <div className="code-main" onScrollCapture={onScroll}>
      {early !== null && (
        <StartingHeader title={namedByMessage(early.text, early.attachments, language)} />
      )}
      {thread !== undefined && context !== null && (
        <ThreadHeader
          thread={thread}
          workspace={workspace}
          context={context}
          hasPanel={hasPanel}
          scrolled={scrolled}
        />
      )}
      <SidePanelFrame
        // While its thread is being made an open panel has its place already: it fills after.
        disabled={!hasPanel && (PanelHost === null || early === null)}
        filled={filled}
        panel={PanelHost !== null && context !== null ? <PanelHost context={context} /> : null}
      >
        <div ref={stage} className="code-stage" onKeyDownCapture={onKeyDownCapture}>
          <ThreadStage
            empty={empty}
            // The question names the project chosen in the box under it.
            project={project?.name ?? null}
            // …and its name opens the same project picker as the strip under the box.
            {...(strip === undefined
              ? {}
              : {
                  projectMenu: (trigger: ReactElement<Record<string, unknown>>) => (
                    <ProjectMenu
                      project={strip.project}
                      side="bottom"
                      align="center"
                      trigger={() => trigger}
                    />
                  ),
                })}
            suggestions={suggestions}
            // The tool chosen for the new thread near or at its plan's limit: said before the
            // first message, in the words of the line a thread shows above its pill.
            note={<UsageWarning providerId={provider?.id ?? null} />}
            onSuggestion={onSuggestion}
            background={
              <Backdrop
                {...backdrop}
                clearZones={zones}
                calm={hasText}
                leaving={!empty}
                paused={empty && !visible}
              />
            }
            status={
              thread !== undefined && (
                <>
                  {workspace !== undefined && (preparing || undecided) ? (
                    <PrepStatus
                      workspace={workspace}
                      items={listed}
                      editing={editing}
                      {...(canEdit ? { onEditQueued: editQueued } : {})}
                    />
                  ) : (
                    // Only what waits in the queue: what the turn does and for how long is the
                    // thread's own last line, and Stop is the pill's.
                    <StatusLine
                      state="idle"
                      queued={thread.queued}
                      editing={editing}
                      {...(canEdit ? { onEditQueued: editQueued } : {})}
                      onRemoveQueued={(queuedId) => {
                        host
                          .call('sessions.editQueued', {
                            threadId: thread.id,
                            queuedId,
                            text: null,
                          })
                          .catch(report);
                      }}
                      onSendQueuedNow={(queuedId) => {
                        host
                          .call('sessions.sendQueued', { threadId: thread.id, queuedId })
                          .catch(report);
                      }}
                    />
                  )}
                  <WaitingChip
                    key="waiting"
                    stage={stage}
                    threadId={thread.id}
                    waiting={state === 'waiting'}
                  />
                  {/* While the Environment names them beside the thread, they are said there. */}
                  {!environmentShown && (
                    <SubagentsChip
                      key="subagents"
                      items={items}
                      running={busy}
                      onOpen={openAgent}
                    />
                  )}
                  <LimitChips threadId={thread.id} providerId={provider?.id ?? null} said={said} />
                  <NextChip key="next" answered={answeredIn === thread.id} />
                </>
              )
            }
            composer={<DictatingComposer {...box} />}
          >
            {/* Files dropped anywhere on the chat go to its composer. */}
            <ChatDrop composer={composer} />
            {early !== null && (
              <StartingConversation
                begun={early}
                activity={stepWords(
                  s,
                  resolved.workspace === 'worktree' && !resolved.reading ? 'worktree' : 'tool',
                  provider?.name ?? '',
                  false,
                )}
              />
            )}
            {thread !== undefined && <ThreadFind threadId={thread.id} />}
            {thread !== undefined && timeline !== null && (
              // The list holds an answer's text as of its last change; what was written since
              // is kept beside it, for the row that shows it (`items.ts`).
              <LiveTextContext.Provider value={liveTextsOf(thread.id)}>
                <SubagentFrame
                  items={items}
                  open={agentOpen}
                  onBack={closeAgent}
                  cwd={workspace?.folder ?? thread.cwd}
                >
                  <CodeTimeline
                    key={thread.id}
                    threadId={thread.id}
                    items={items}
                    running={busy || loaded.sending}
                    sends={loaded.sends}
                    activity={making}
                    cwd={workspace?.folder ?? thread.cwd}
                    hasOlder={loaded.hasOlder}
                    loadingOlder={loaded.loadingOlder}
                    onLoadOlder={() => loadOlder(thread.id)}
                    {...timeline}
                    {...startRows}
                  />
                </SubagentFrame>
              </LiveTextContext.Provider>
            )}
          </ThreadStage>
          {context !== null && <EnvironmentCards context={context} />}
        </div>
      </SidePanelFrame>
    </div>
  );
}

/**
 * The limit's chips over the message box. While a continuation is scheduled its line says the
 * moment, and the usage warning beside it would say the same moment again: it steps aside.
 * While the last turn's notice writes when the limit resets, the warning keeps its meter and
 * leaves the hour to the notice (`said`).
 */
function LimitChips({
  threadId,
  providerId,
  said,
}: {
  readonly threadId: string;
  readonly providerId: string | null;
  readonly said: number | null;
}) {
  const continuing = useContinuation(threadId);
  return (
    <>
      <ContinuingLine threadId={threadId} />
      {continuing === null && <UsageWarning providerId={providerId} said={said} />}
    </>
  );
}
