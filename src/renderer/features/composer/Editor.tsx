import {
  type ClipboardEventHandler,
  type FocusEventHandler,
  type KeyboardEventHandler,
  type ReactNode,
  type Ref,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { type CoreListener, EditorCore } from './editor/core';
import type { ComposerChip } from './types';

export interface EditorProps {
  /** The editor itself: the document, its edits and its selection. */
  readonly ref: Ref<EditorCore | null>;
  readonly listener: CoreListener;
  readonly label: string;
  readonly placeholder: string;
  /** What a chip shows; the editor only gives it a place in the text. */
  readonly renderChip: (chip: ComposerChip) => ReactNode;
  readonly onKeyDown: KeyboardEventHandler<HTMLDivElement>;
  readonly onPaste: ClipboardEventHandler<HTMLDivElement>;
  readonly onFocus?: FocusEventHandler<HTMLDivElement>;
  readonly onBlur?: FocusEventHandler<HTMLDivElement>;
  /** The open `@` or `/` menu and its active row, for assistive technology. */
  readonly menuId?: string | undefined;
  readonly activeId?: string | undefined;
}

/**
 * The editable text. React draws the element and the inside of each chip;
 * the text between them belongs to `EditorCore`, which edits it in place.
 * Typing therefore never renders this component: it renders again only when
 * a chip comes or goes.
 */
export function Editor({
  ref,
  listener,
  label,
  placeholder,
  renderChip,
  onKeyDown,
  onPaste,
  onFocus,
  onBlur,
  menuId,
  activeId,
}: EditorProps) {
  const root = useRef<HTMLDivElement>(null);
  const core = useRef<EditorCore | null>(null);
  const latest = useRef(listener);
  latest.current = listener;
  const [chips, setChips] = useState<readonly ComposerChip[]>([]);

  useLayoutEffect(() => {
    const element = root.current;
    if (element === null) return;
    const made = new EditorCore(element, {
      change: (state, prev) => {
        if (state.doc.chips !== prev.chips) setChips(state.doc.chips);
        latest.current.change(state, prev);
      },
      select: (state) => latest.current.select(state),
    });
    core.current = made;
    const stop = made.mount();
    return () => {
      stop();
      core.current = null;
    };
  }, []);
  useImperativeHandle<EditorCore | null, EditorCore | null>(ref, () => core.current, []);

  return (
    <>
      {/* biome-ignore lint/a11y/useSemanticElements: a textarea cannot hold chips */}
      <div
        ref={root}
        className="composer-editor"
        role="textbox"
        aria-multiline="true"
        aria-label={label}
        aria-autocomplete={menuId === undefined ? undefined : 'list'}
        aria-controls={menuId}
        aria-activedescendant={activeId}
        data-placeholder={placeholder}
        contentEditable
        suppressContentEditableWarning
        spellCheck={false}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onFocus={onFocus}
        onBlur={onBlur}
      />
      {chips.map((chip) => {
        const host = core.current?.hosts.get(chip);
        return host === undefined ? null : createPortal(renderChip(chip), host, chip.id);
      })}
    </>
  );
}
