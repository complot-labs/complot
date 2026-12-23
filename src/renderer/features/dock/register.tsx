import { type ComponentProps, Suspense } from 'react';
import type { DockTab } from '../../../shared/dock';
import { currentStrings } from '../../lib/i18n';
import { fetchAhead } from '../../lib/parts';
import { commandPalette } from '../../ui/palette-store';
import { followPreview } from '../code/preview/follow';
import {
  activeThread,
  isDesk,
  type PanelTabKind,
  panel,
  registerPanelHost,
  type ThreadContext,
} from '../code/workbench';
import { FirstPictureHold } from '../shell/first-picture';
import { answerRequest, canAnswer, followThreads, rememberTab, showKind } from './actions';
import { browserKind } from './browser/kind';
import { registerDevice } from './device/kind';
import { filesKind } from './files/kind';
import { findKind, listKinds, registerDockKind } from './kinds';
import { flushLayouts, useLayout } from './store';
import { dockStrings } from './strings';
import { terminalKind } from './terminal/kind';
import { followAgent } from './viewer/follow';
import { fileKind } from './viewer/kind';

type Host = typeof import('./DockHost')['default'];
let Host: Host | null = null;
let hostLoading: Promise<unknown> | null = null;

/** Loads the tab system once; the panel opens drawn when it was loaded before it opened. */
function loadHost(): Promise<unknown> {
  hostLoading ??= import('./DockHost').then(
    (module) => {
      Host = module.default;
    },
    (error: unknown) => {
      // Tried again by the next one who asks.
      hostLoading = null;
      throw error;
    },
  );
  return hostLoading;
}
// Read ahead while the window starts, with the other parts fetched apart (`lib/parts`).
fetchAhead(loadHost);

function HostBody({ context }: { readonly context: ThreadContext }) {
  // Suspends only when the panel opens before the tab system arrived.
  if (Host === null) throw loadHost();
  return <Host context={context} />;
}

function DockPanel({ context }: { readonly context: ThreadContext }) {
  // On the way in, an open panel is part of the first picture: the window waits for it.
  return (
    <Suspense fallback={<FirstPictureHold />}>
      <HostBody context={context} />
    </Suspense>
  );
}

/**
 * What the seam gets as a kind's component: the kind's first tab, drawn the
 * way the tab system draws it. The tab system itself never uses it.
 */
function Bridge({
  kindId,
  context,
  active,
  request,
}: ComponentProps<PanelTabKind['Component']> & { readonly kindId: string }) {
  const layout = useLayout(context.threadId);
  const extra = findKind(listKinds(), kindId)?.extra;
  if (!active || layout === undefined || extra == null) return null;
  const tab: DockTab = layout.tabs.find((item) => item.kind === kindId) ?? {
    id: kindId,
    kind: kindId,
    state: {},
  };
  const Body = extra.Component;
  return (
    <Suspense fallback={<FirstPictureHold />}>
      <Body
        tab={tab}
        context={context}
        request={request}
        remember={(patch) => rememberTab(context.threadId, tab.id, patch)}
      />
    </Suspense>
  );
}

type SeamProps = ComponentProps<PanelTabKind['Component']>;
const FilesBridge = (props: SeamProps) => <Bridge kindId="files" {...props} />;
const FileBridge = (props: SeamProps) => <Bridge kindId="file" {...props} />;
const TerminalBridge = (props: SeamProps) => <Bridge kindId="terminal" {...props} />;
const BrowserBridge = (props: SeamProps) => <Bridge kindId="browser" {...props} />;
const DeviceBridge = (props: SeamProps) => <Bridge kindId="device" {...props} />;

const hasPanel = (): boolean => activeThread.get() !== null;
const hasTerminal = (): boolean => {
  const context = activeThread.get();
  return context !== null && !isDesk(context);
};

/** The last change made in a panel does not wait to be saved while the window goes. */
function saveAsItGoes(): () => void {
  const now = (): void => void flushLayouts();
  window.addEventListener('pagehide', now);
  document.addEventListener('visibilitychange', now);
  return () => {
    window.removeEventListener('pagehide', now);
    document.removeEventListener('visibilitychange', now);
  };
}

/**
 * Everything the side panel of the Code section registers, in one call:
 *
 *  - the panel's body (`registerPanelHost`): the tab system;
 *  - its own tab kinds through the seam: `files`, `file`, `terminal`, `browser`, `device`;
 *  - the answer to `panel.open(request)`;
 *  - the panel's open state and width per thread;
 *  - "Follow the agent": while the setting is on, the file the agent edits shows in the viewer;
 *  - its commands in the palette (its shortcuts are in the shortcut registry).
 *
 * Nothing heavy loads here: the tab system and each tab's body are read ahead
 * while the window starts (`lib/parts`). Returns the undo.
 */
export function registerDock(): () => void {
  const group = (language: 'en' | 'es'): string => dockStrings[language].group;
  const undo = [
    registerDockKind(filesKind.seam, filesKind.extra, FilesBridge),
    registerDockKind(fileKind.seam, fileKind.extra, FileBridge),
    registerDockKind(terminalKind.seam, terminalKind.extra, TerminalBridge),
    registerDockKind(browserKind.seam, browserKind.extra, BrowserBridge),
    registerDevice(DeviceBridge),
    registerPanelHost(DockPanel),
    panel.onOpen((request, context) => {
      // Nothing here shows this: the one who asked falls back to what it does without a panel.
      if (!canAnswer(request, context)) return false;
      void answerRequest(request, context);
      return true;
    }),
    followThreads(),
    saveAsItGoes(),
    followAgent(),
    // Web work a turn made shows in the thread's panel by itself.
    followPreview(),
    commandPalette.register(
      {
        id: 'dock.showFiles',
        title: (language) => dockStrings[language].showFiles,
        group,
        icon: 'folder-tree',
        shortcut: 'dock.showFiles',
        when: hasPanel,
        run: () => showKind('files'),
      },
      {
        id: 'dock.showTerminal',
        title: (language) => dockStrings[language].showTerminal,
        group,
        icon: 'terminal',
        shortcut: 'dock.showTerminal',
        when: hasTerminal,
        run: () => showKind('terminal'),
      },
      {
        id: 'dock.showBrowser',
        title: (language) => dockStrings[language].showBrowser,
        group,
        icon: 'globe',
        shortcut: 'dock.showBrowser',
        when: hasPanel,
        run: () => showKind('browser'),
      },
    ),
  ];
  return () => {
    for (const off of undo.reverse()) off();
  };
}

/** For callers outside React that need the words of the current language. */
export const dockWords = () => currentStrings(dockStrings);
