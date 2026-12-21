import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { mediaKindOf, nameOf } from '../../../../shared/media';
import type { Item } from '../../../../shared/sessions';
import { LiveTextContext, useWholeTexts } from '../live';
import { sameKey, threadMedia, type Viewable } from './derive';
import { MediaViewer } from './Viewer';

/**
 * The one viewer of a conversation. Every picture, clip and sound of the
 * thread opens in it, and it walks through all of them in the order they
 * appear, also those that arrive while it is open.
 */

export type OpenInViewer = (entry: Viewable) => void;

const ViewerContext = createContext<OpenInViewer | null>(null);

/** Opens something in the thread's viewer; `null` outside a viewer (the part is then not a button). */
export function useOpenInViewer(): OpenInViewer | null {
  return useContext(ViewerContext);
}

/** The viewer of each thread on screen, for parts outside its timeline (the side panel's files). */
const mounted = new Map<string, OpenInViewer>();

/**
 * Opens a picture, clip or sound in the viewer of a thread on screen. False
 * when the file is none of those or that thread has no viewer mounted: the
 * caller then shows it its own way.
 */
export function showInViewer(threadId: string, path: string): boolean {
  const open = mounted.get(threadId);
  const kind = mediaKindOf(path);
  if (open === undefined || kind === null || kind === 'file') return false;
  open({ path, name: nameOf(path), kind, stored: false });
  return true;
}

export interface MediaViewerProviderProps {
  /** The thread: parts outside the timeline reach its viewer through it. */
  readonly threadId?: string | null;
  /** The loaded items of the thread, in order: what the viewer walks through. */
  readonly items: readonly Item[];
  readonly children: ReactNode;
}

export function MediaViewerProvider({
  threadId = null,
  items,
  children,
}: MediaViewerProviderProps) {
  const [opened, setOpened] = useState<Viewable | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const open = useCallback<OpenInViewer>((entry) => {
    setOpened(entry);
    setCurrent(entry.path);
  }, []);
  // An answer still being written holds its words beside the list (`live.ts`): a picture it
  // names has its place in the order from the start. Read only while the viewer is open.
  const live = useContext(LiveTextContext);
  const written = useWholeTexts(items, opened === null ? null : live);
  const entries = useMemo(() => {
    if (opened === null) return [];
    const all = threadMedia(written);
    // Something the items do not list as such (a picture written differently in prose): first.
    return all.some((entry) => sameKey(entry.path) === sameKey(opened.path))
      ? all
      : [opened, ...all];
  }, [opened, written]);
  const close = useCallback(() => {
    setOpened(null);
    setCurrent(null);
  }, []);
  useEffect(() => {
    if (threadId === null) return;
    mounted.set(threadId, open);
    return () => {
      if (mounted.get(threadId) === open) mounted.delete(threadId);
    };
  }, [threadId, open]);
  return (
    <ViewerContext.Provider value={open}>
      {children}
      {opened !== null && current !== null && (
        <MediaViewer entries={entries} current={current} onCurrent={setCurrent} onClose={close} />
      )}
    </ViewerContext.Provider>
  );
}
