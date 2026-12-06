import '../ship.css';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import type { Attachment } from '../../../../shared/sessions';
import { host } from '../../../lib/host';
import { setSetting, useSetting } from '../../../lib/settings';
import { Button, Input, Tab, TabList, TabPanel, Tabs } from '../../../ui';
import {
  activeThread,
  getPanelHost,
  type PanelRequest,
  panel,
  registerMessageTarget,
  registerPanelHost,
  registerTurnSnapshots,
  type ThreadContext,
  type TurnSnapshots,
  turnSnapshots,
  useHeaderItems,
  usePanelTabs,
} from '../../code/workbench';
import { PanelToggle, SidePanelFrame } from '../../shell';
import { registerShip } from '../index';
import { onThreadPullRequests } from '../store';

/**
 * `#/dev/ship`: the shipping lane on its own. It stands in for the thread
 * screen: sets the thread on screen to a folder you give it, draws the header
 * items and the side panel's tabs from the seam, and lists what the message
 * being written received. For developers; its text skips i18n.
 */

const FOLDER_KEY = 'ship.dev.folder';

interface Received {
  readonly chips: readonly Attachment[];
  readonly sent: readonly string[];
  readonly inserted: readonly string[];
}

const NOTHING: Received = { chips: [], sent: [], inserted: [] };

interface DevHandle {
  open(folder: string): Promise<string>;
  startTurn(): Promise<void>;
  endTurn(): Promise<void>;
  received(): Received;
  thread(): ThreadContext | null;
  /** Writes a setting, for scripted runs (panel width, diff layout). */
  setting(key: string, value: unknown): Promise<void>;
}

declare global {
  interface Window {
    __shipDev?: DevHandle;
  }
}

/** Says "this window has a side panel" while the page draws its own; never mounted by the app. */
function OwnPanel() {
  return null;
}

export function ShipDevPage() {
  const [folder, setFolder] = useState(() => localStorage.getItem(FOLDER_KEY) ?? '');
  const [context, setContext] = useState<ThreadContext | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [received, setReceived] = useState<Received>(NOTHING);
  const receivedRef = useRef(received);
  receivedRef.current = received;
  const contextRef = useRef(context);
  contextRef.current = context;

  // The turns of the stand-in thread: a snapshot when one starts, another when it ends.
  const turns = useRef<TurnSnapshots[]>([]);
  const turnListeners = useRef(new Set<(threadId: string) => void>());
  const [turnCount, setTurnCount] = useState(0);
  const [turnOpen, setTurnOpen] = useState(false);

  useEffect(() => {
    // Stays registered when the page is left, as the app has it from its start.
    registerShip();
    // The page is its own thread screen: it has a side panel and records its turns itself.
    const offHost = getPanelHost() === null ? registerPanelHost(OwnPanel) : null;
    const appTurns = turnSnapshots();
    const offTurns = registerTurnSnapshots({
      list: async () => [...turns.current],
      subscribe: (listener) => {
        turnListeners.current.add(listener);
        return () => turnListeners.current.delete(listener);
      },
    });
    return () => {
      offTurns();
      // The app's own record of turns comes back when the page is left.
      if (appTurns !== null) registerTurnSnapshots(appTurns);
      offHost?.();
      activeThread.set(null);
    };
  }, []);

  const open = useCallback(async (path: string): Promise<string> => {
    const where = path.trim();
    setError(null);
    const info = await host.call('git.inspect', { folder: where });
    let threadId = `ship-dev-${Date.now().toString(36)}`;
    try {
      const thread = await host.call('sessions.createThread', {
        scope: { kind: 'scratch' },
        cwd: where,
        providerId: 'demo',
        controls: {},
        title: 'Ship dev',
        instructions: null,
      });
      threadId = thread.id;
    } catch {
      // Without the demo provider the page still works on a thread of its own invention.
    }
    turns.current = [];
    setTurnCount(0);
    setTurnOpen(false);
    setReceived(NOTHING);
    localStorage.setItem(FOLDER_KEY, where);
    const next: ThreadContext = {
      threadId,
      cwd: where,
      projectId: null,
      repository: info.isRepository,
    };
    activeThread.set(next);
    setContext(next);
    return threadId;
  }, []);

  const told = useCallback((): void => {
    const id = contextRef.current?.threadId;
    if (id !== undefined) for (const listener of [...turnListeners.current]) listener(id);
    setTurnCount(turns.current.length);
  }, []);
  const startTurn = useCallback(async (): Promise<void> => {
    const now = contextRef.current;
    if (now === null || now.cwd === null) return;
    const before = await host.call('git.snapshot', { folder: now.cwd, threadId: now.threadId });
    turns.current = [
      ...turns.current,
      { turnId: `turn-${turns.current.length + 1}`, before: before.id, after: null },
    ];
    setTurnOpen(true);
    told();
  }, [told]);
  const endTurn = useCallback(async (): Promise<void> => {
    const now = contextRef.current;
    const last = turns.current.at(-1);
    if (now === null || now.cwd === null || last === undefined || last.after !== null) return;
    const after = await host.call('git.snapshot', { folder: now.cwd, threadId: now.threadId });
    turns.current = [...turns.current.slice(0, -1), { ...last, after: after.id }];
    setTurnOpen(false);
    told();
  }, [told]);

  // The stand-in for the message being written: it only keeps what it is given.
  const threadId = context?.threadId ?? null;
  useEffect(() => {
    if (threadId === null) return;
    return registerMessageTarget(threadId, {
      add: (attachment) =>
        setReceived((previous) => ({ ...previous, chips: [...previous.chips, attachment] })),
      insertText: (text) =>
        setReceived((previous) => ({ ...previous, inserted: [...previous.inserted, text] })),
      send: (text) => setReceived((previous) => ({ ...previous, sent: [...previous.sent, text] })),
      focus: () => undefined,
    });
  }, [threadId]);

  useEffect(() => {
    window.__shipDev = {
      open,
      startTurn,
      endTurn,
      received: () => receivedRef.current,
      thread: () => contextRef.current,
      setting: (key, value) => setSetting(key as never, value as never),
    };
    return () => {
      window.__shipDev = undefined;
    };
  }, [open, startTurn, endTurn]);

  const run = (work: Promise<unknown>): void => {
    void work.catch((failure: unknown) =>
      setError(failure instanceof Error ? failure.message : String(failure)),
    );
  };

  return (
    <div className="ship-dev" data-ship="dev">
      <Workbench context={context}>
        <div className="ship-dev-main">
          <form
            className="ship-dev-row"
            onSubmit={(event) => {
              event.preventDefault();
              run(open(folder));
            }}
          >
            <Input
              size={28}
              id="ship-dev-folder"
              aria-label="Folder"
              placeholder="The path of a temporary repository"
              value={folder}
              onChange={(event) => setFolder(event.target.value)}
              fieldClassName="ship-grow"
            />
            <Button type="submit" variant="outline" size={28} data-ship="dev-open">
              Open
            </Button>
          </form>
          {error !== null && <p className="ship-badline">{error}</p>}
          {context !== null && (
            <>
              <div className="ship-dev-row">
                <Button
                  variant="outline"
                  size={28}
                  disabled={turnOpen}
                  data-ship="dev-turn-start"
                  onClick={() => run(startTurn())}
                >
                  Start a turn
                </Button>
                <Button
                  variant="outline"
                  size={28}
                  disabled={!turnOpen}
                  data-ship="dev-turn-end"
                  onClick={() => run(endTurn())}
                >
                  End the turn
                </Button>
                <span className="ship-count" data-ship="dev-turns">
                  {turnCount} {turnCount === 1 ? 'turn' : 'turns'}
                  {turnOpen ? ', one running' : ''}
                </span>
              </div>
              <h2>Chips in the message ({received.chips.length})</h2>
              <ul data-ship="dev-chips">
                {received.chips.map((chip, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: an append-only list
                  <li key={index}>
                    <pre>{describe(chip)}</pre>
                  </li>
                ))}
              </ul>
              <h2>Messages sent ({received.sent.length})</h2>
              <ul data-ship="dev-sent">
                {received.sent.map((text, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: an append-only list
                  <li key={index}>
                    <pre>{text}</pre>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </Workbench>
    </div>
  );
}

function describe(chip: Attachment): string {
  if (chip.kind !== 'selection') return JSON.stringify(chip, null, 2);
  const lines =
    chip.startLine === chip.endLine ? `${chip.startLine}` : `${chip.startLine}-${chip.endLine}`;
  return `${chip.path}:${lines}\nnote: ${chip.note ?? ''}\n${chip.text}`;
}

/**
 * The stand-in thread screen: a header with the registered items, and the
 * shell's side panel with one tab per registered kind that applies.
 */
function Workbench({
  context,
  children,
}: {
  readonly context: ThreadContext | null;
  readonly children: ReactNode;
}) {
  const items = useHeaderItems();
  const kinds = usePanelTabs();
  const [, setTick] = useState(0);
  const [tab, setTab] = useState('changes');
  const [requests, setRequests] = useState<Readonly<Record<string, PanelRequest>>>({});

  // `when` reads what is known of the thread's pull request, which arrives later.
  useEffect(() => onThreadPullRequests(() => setTick((value) => value + 1)), []);

  useEffect(
    () =>
      panel.onOpen((request) => {
        setRequests((previous) => ({ ...previous, [request.kind]: request }));
        setTab(request.kind);
        void setSetting('workspace.panelOpen', true);
      }),
    [],
  );

  const list =
    context === null ? [] : kinds.filter((kind) => kind.when === undefined || kind.when(context));
  const current = list.some((kind) => kind.id === tab) ? tab : (list[0]?.id ?? '');
  // As in the app: a tab is in front only while the panel that holds it is open.
  const panelOpen = useSetting('workspace.panelOpen');

  const head = (
    <header className="ship-dev-head">
      <h1>{context === null ? 'Ship' : (context.cwd ?? context.threadId)}</h1>
      {context !== null && items.map((item) => <item.Component key={item.id} context={context} />)}
      {list.length > 0 && <PanelToggle />}
    </header>
  );

  if (context === null || list.length === 0) {
    return (
      <>
        {head}
        {children}
      </>
    );
  }

  return (
    <Tabs value={current} onValueChange={setTab} className="contents">
      <SidePanelFrame
        label="Side panel"
        tabs={
          <TabList label="Side panel">
            {list.map((kind) => (
              <Tab key={kind.id} value={kind.id} icon={kind.icon}>
                {kind.title()}
              </Tab>
            ))}
          </TabList>
        }
        panel={list.map((kind) => (
          <TabPanel key={kind.id} value={kind.id} keepMounted className="ship-dev-panel">
            <kind.Component
              context={context}
              active={panelOpen && kind.id === current}
              request={requests[kind.id] ?? null}
            />
          </TabPanel>
        ))}
      >
        {head}
        {children}
      </SidePanelFrame>
    </Tabs>
  );
}
