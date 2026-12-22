import type { ReactNode } from 'react';
import type { Thread } from '../../../../shared/sessions';
import { useStrings } from '../../../lib/i18n';
import { titleOf } from '../derive';
import { ThreadGlyph } from '../sidebar/ThreadRow';
import { useCodeData } from '../state';
import { codeStrings } from '../strings';
import { marksIn } from './marks';

/** A name with what was typed marked in it. */
export function Marked({ text, query }: { readonly text: string; readonly query: string }) {
  return (
    <span className="code-marked">
      <Pieces text={text} query={query} />
    </span>
  );
}

function Pieces({ text, query }: { readonly text: string; readonly query: string }) {
  return marksIn(text, query).map((piece, index) =>
    // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one title are a fixed list
    piece.hit ? <b key={index}>{piece.text}</b> : piece.text,
  );
}

export interface FoundRowProps {
  readonly thread: Thread;
  /** What was typed, to mark in the title; empty when it was found in the conversation. */
  readonly query: string;
  /** The row the keys are on. */
  readonly active: boolean;
  readonly onOpen: () => void;
  /** The second line: the project, or the words around what was found. Nothing: one line. */
  readonly children?: ReactNode;
}

/** A thread the search found: its title across the row, and under it where it is. */
export function FoundRow({ thread, query, active, onOpen, children }: FoundRowProps) {
  const s = useStrings(codeStrings);
  const data = useCodeData();
  const workspace = data.workspaces.get(thread.id);
  const second = children !== undefined && children !== false && children !== null;
  return (
    <button
      type="button"
      className="code-found"
      data-thread={thread.id}
      data-active={active ? '' : undefined}
      onClick={onOpen}
    >
      <span className="ui-row-lead">
        <ThreadGlyph
          thread={thread}
          workspace={workspace}
          pullRequest={data.pullRequests.get(thread.id)}
        />
      </span>
      <span className="code-found-text">
        <span className="code-found-title" data-plain={query === '' ? '' : undefined}>
          <Pieces text={titleOf(thread, workspace, s.newThread)} query={query} />
        </span>
        {second && <span className="code-found-line">{children}</span>}
      </span>
    </button>
  );
}
