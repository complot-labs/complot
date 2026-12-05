import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import type { Item } from '../../../../shared/sessions';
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

export interface MediaViewerProviderProps {
  /** The loaded items of the thread, in order: what the viewer walks through. */
  readonly items: readonly Item[];
  readonly children: ReactNode;
}

export function MediaViewerProvider({ items, children }: MediaViewerProviderProps) {
  const [opened, setOpened] = useState<Viewable | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const open = useCallback<OpenInViewer>((entry) => {
    setOpened(entry);
    setCurrent(entry.path);
  }, []);
  const entries = useMemo(() => {
    if (opened === null) return [];
    const all = threadMedia(items);
    // Something the items do not list as such (a picture written differently in prose): first.
    return all.some((entry) => sameKey(entry.path) === sameKey(opened.path))
      ? all
      : [opened, ...all];
  }, [opened, items]);
  const close = useCallback(() => {
    setOpened(null);
    setCurrent(null);
  }, []);
  return (
    <ViewerContext.Provider value={open}>
      {children}
      {opened !== null && current !== null && (
        <MediaViewer entries={entries} current={current} onCurrent={setCurrent} onClose={close} />
      )}
    </ViewerContext.Provider>
  );
}
