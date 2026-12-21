import { type ReactNode, useMemo } from 'react';
import { cx } from '../../ui/cx';
import {
  type ThreadActions,
  ThreadContext,
  type ThreadContextValue,
  useStableActions,
} from './context';

export interface ThreadScopeProps extends ThreadActions {
  /** Whether the text of the tool's thinking can be opened. */
  readonly showReasoning?: boolean;
  /** The folder the thread works in: paths in its words are read from it (folder chips). */
  readonly cwd?: string | null;
  readonly className?: string;
  readonly children: ReactNode;
}

/**
 * Parts of the kit outside a timeline (a request card in a side panel, a work
 * row in a summary): gives them the thread's own values, its container for
 * the width rules, and the caller's callbacks.
 */
export function ThreadScope({
  showReasoning = true,
  cwd = null,
  className,
  children,
  ...callbacks
}: ThreadScopeProps) {
  const actions = useStableActions(callbacks);
  const value = useMemo<ThreadContextValue>(
    () => ({ actions, showReasoning, cwd }),
    [actions, showReasoning, cwd],
  );
  return (
    <div className={cx('th-scope', className)}>
      <ThreadContext.Provider value={value}>{children}</ThreadContext.Provider>
    </div>
  );
}
