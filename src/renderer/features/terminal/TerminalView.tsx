import type { ISearchResultChangeEvent } from '@xterm/addon-search';
import { type Ref, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { TerminalInfo } from '../../../shared/terminal';
import { useStrings } from '../../lib/i18n';
import { useSetting } from '../../lib/settings';
import { useStore } from '../../lib/store';
import { useWindowVisibility } from '../../lib/visibility';
import { TerminalController, type TerminalSearchOptions, type ViewSettings } from './controller';
import { terminalStrings } from './strings';
import { terminalLook } from './theme';
import './terminal.css';

export type { TerminalSearchOptions } from './controller';

/** What a parent can do with a terminal view (search bar, focus). */
export interface TerminalViewHandle {
  /** Selects the next match; false when there is none. */
  findNext(term: string, options?: TerminalSearchOptions): boolean;
  findPrevious(term: string, options?: TerminalSearchOptions): boolean;
  clearSearch(): void;
  /**
   * Hears what a find matched (`findCount` in `find.ts` turns it into the row's count): after
   * each step, and again when the output changes while it is searched. Returns the way to stop.
   */
  onFindResults(listener: (results: ISearchResultChangeEvent) => void): () => void;
  focus(): void;
  /** The selected text; empty when nothing is selected. */
  selection(): string;
  /** Empties this view's scrollback and screen, keeping the line the prompt is on. */
  clear(): void;
}

export interface TerminalViewProps {
  /** The host session to show (`terminal.create` / `terminal.list`). */
  readonly sessionId: string;
  /**
   * False while the view is off screen for a reason the page cannot see (a
   * background tab kept mounted). It then stops drawing and, after a short
   * while, detaches from the stream. Default true. A hidden window and a view
   * scrolled out of sight are noticed on their own.
   */
  readonly visible?: boolean;
  readonly autoFocus?: boolean;
  readonly className?: string;
  /** Every change of the session (cwd, running command, exit, addresses found). */
  readonly onInfo?: (info: TerminalInfo) => void;
  readonly onExit?: (exitCode: number | null) => void;
  /** The title the shell or program set. */
  readonly onTitle?: (title: string) => void;
  readonly ref?: Ref<TerminalViewHandle>;
}

function useViewSettings(): ViewSettings {
  const fontFamily = useSetting('terminal.fontFamily');
  const fontSize = useSetting('terminal.fontSize');
  const lineHeight = useSetting('terminal.lineHeight');
  const cursorStyle = useSetting('terminal.cursorStyle');
  const scrollback = useSetting('terminal.scrollback');
  const copyOnSelect = useSetting('terminal.copyOnSelect');
  const rightClickPaste = useSetting('terminal.rightClickPaste');
  const bell = useSetting('terminal.bell');
  return useMemo(
    () => ({
      fontFamily,
      fontSize,
      lineHeight,
      cursorStyle,
      scrollback,
      copyOnSelect,
      rightClickPaste,
      bell,
    }),
    [
      fontFamily,
      fontSize,
      lineHeight,
      cursorStyle,
      scrollback,
      copyOnSelect,
      rightClickPaste,
      bell,
    ],
  );
}

/**
 * A live terminal: one session of the host, drawn with xterm in the terminal
 * well. The session outlives the view; mounting a view again (or in another
 * window) shows the same screen and scrollback.
 */
export function TerminalView({
  sessionId,
  visible = true,
  autoFocus = false,
  className,
  onInfo,
  onExit,
  onTitle,
  ref,
}: TerminalViewProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const mountRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<TerminalController | null>(null);
  // Whoever listens to the find (the panel's find row); the controller of the moment reports to them.
  const findListeners = useRef(new Set<(results: ISearchResultChangeEvent) => void>());
  const [onFindResults] = useState(() => (results: ISearchResultChangeEvent) => {
    for (const listener of findListeners.current) listener(results);
  });
  const settings = useViewSettings();
  const look = useStore(terminalLook());
  const text = useStrings(terminalStrings);
  const windowVisibility = useWindowVisibility();
  const [inView, setInView] = useState(true);
  const shown = visible && inView && windowVisibility === 'visible';
  const latest = useRef({
    settings,
    look,
    text,
    shown,
    autoFocus,
    callbacks: { onInfo, onExit, onTitle, onFindResults },
  });
  latest.current = {
    settings,
    look,
    text,
    shown,
    autoFocus,
    callbacks: { onInfo, onExit, onTitle, onFindResults },
  };

  useEffect(() => {
    const root = rootRef.current;
    const mount = mountRef.current;
    if (root === null || mount === null) return;
    const current = latest.current;
    const controller = new TerminalController(
      root,
      mount,
      sessionId,
      current.settings,
      current.look,
      current.text,
      current.callbacks,
    );
    controllerRef.current = controller;
    controller.setShown(current.shown);
    if (current.autoFocus && current.shown) controller.focus();
    const observer = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (entry !== undefined) setInView(entry.isIntersecting);
    });
    observer.observe(root);
    return () => {
      observer.disconnect();
      controllerRef.current = null;
      controller.dispose();
    };
  }, [sessionId]);

  useEffect(() => controllerRef.current?.setShown(shown), [shown]);
  useEffect(() => controllerRef.current?.setSettings(settings), [settings]);
  useEffect(() => controllerRef.current?.setLook(look), [look]);
  useEffect(() => controllerRef.current?.setText(text), [text]);
  useEffect(
    () => controllerRef.current?.setCallbacks({ onInfo, onExit, onTitle, onFindResults }),
    [onInfo, onExit, onTitle, onFindResults],
  );
  useEffect(() => {
    if (autoFocus && shown) controllerRef.current?.focus();
  }, [autoFocus, shown]);

  useImperativeHandle(
    ref,
    () => ({
      findNext: (term, options) => controllerRef.current?.findNext(term, options) ?? false,
      findPrevious: (term, options) => controllerRef.current?.findPrevious(term, options) ?? false,
      clearSearch: () => controllerRef.current?.clearSearch(),
      onFindResults: (listener) => {
        findListeners.current.add(listener);
        return () => findListeners.current.delete(listener);
      },
      focus: () => controllerRef.current?.focus(),
      selection: () => controllerRef.current?.selection() ?? '',
      clear: () => controllerRef.current?.clear(),
    }),
    [],
  );

  return (
    <div ref={rootRef} className={['terminal-view', className].filter(Boolean).join(' ')}>
      <div ref={mountRef} className="terminal-host" />
    </div>
  );
}
