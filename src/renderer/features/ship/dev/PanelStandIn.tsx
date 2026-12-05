import '../ship.css';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { setSetting } from '../../../lib/settings';
import { Tab, TabList, TabPanel, Tabs } from '../../../ui';
import {
  getPanelHost,
  type PanelRequest,
  panel,
  registerPanelHost,
  type ThreadContext,
  usePanelTabs,
} from '../../code/workbench';
import { onThreadPullRequests } from '../store';

/**
 * A stand-in for the side panel's tab system, for checking the Changes and
 * Pull request tabs inside the real thread screen while the panel's own tab
 * system is not there. Registered from development pages only.
 */

interface Front {
  readonly tab: string;
  readonly requests: Readonly<Record<string, PanelRequest>>;
}

let front: Front = { tab: 'changes', requests: {} };
const watchers = new Set<() => void>();

function setFront(next: Front): void {
  front = next;
  for (const watcher of [...watchers]) watcher();
}

function subscribe(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => {
    watchers.delete(watcher);
  };
}

/** One tab per registered kind that applies to the thread; the body of the shell's side panel. */
export function StandInPanel({ context }: { readonly context: ThreadContext }) {
  const kinds = usePanelTabs();
  const { tab, requests } = useSyncExternalStore(subscribe, () => front);
  const [, setTick] = useState(0);
  // `when` reads what is known of the thread's pull request, which arrives later.
  useEffect(() => onThreadPullRequests(() => setTick((value) => value + 1)), []);

  const list = kinds.filter((kind) => kind.when === undefined || kind.when(context));
  const current = list.some((kind) => kind.id === tab) ? tab : (list[0]?.id ?? '');
  if (list.length === 0) return null;
  return (
    <Tabs
      value={current}
      onValueChange={(value) => setFront({ ...front, tab: value })}
      className="ship-standin"
    >
      <TabList label="Side panel">
        {list.map((kind) => (
          <Tab key={kind.id} value={kind.id} icon={kind.icon}>
            {kind.title()}
          </Tab>
        ))}
      </TabList>
      {list.map((kind) => (
        <TabPanel key={kind.id} value={kind.id} keepMounted className="ship-dev-panel">
          <kind.Component
            context={context}
            active={kind.id === current}
            request={requests[kind.id] ?? null}
          />
        </TabPanel>
      ))}
    </Tabs>
  );
}

let undo: (() => void) | null = null;

/** Registers the stand-in as this window's side panel, unless a panel is already there. */
export function registerStandIn(): boolean {
  if (undo !== null) return true;
  if (getPanelHost() !== null) return false;
  const offHost = registerPanelHost(StandInPanel);
  // Answered here and not in the component: the panel's body is not mounted while it is closed.
  const offOpen = panel.onOpen((request) => {
    setFront({ tab: request.kind, requests: { ...front.requests, [request.kind]: request } });
    void setSetting('workspace.panelOpen', true);
  });
  undo = () => {
    offHost();
    offOpen();
  };
  return true;
}

/** `#/dev/ship/panel`: gives this window the stand-in side panel until it is reloaded. */
export function ShipPanelDev() {
  const [registered, setRegistered] = useState(false);
  useEffect(() => setRegistered(registerStandIn()), []);
  return (
    <div className="flex flex-col items-start gap-12 p-24 text-ui">
      <p data-ship="standin-state">
        {registered
          ? 'A stand-in side panel with the registered tabs is in this window.'
          : 'Another side panel is registered: the stand-in was not put over it.'}
      </p>
      <a className="underline" href="#/">
        Back to the app
      </a>
    </div>
  );
}
