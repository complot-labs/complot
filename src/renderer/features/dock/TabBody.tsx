import { Suspense, useCallback } from 'react';
import type { DockTab } from '../../../shared/dock';
import type { ThreadContext } from '../code/workbench';
import { ErrorBoundary } from '../shell/ErrorBoundary';
import { rememberTab } from './actions';
import type { DockKind } from './kinds';
import { useRequest } from './store';

/** What is in one tab, wherever it stands: the panel, or a place among the terminals. */
export function TabBody({
  tab,
  kind,
  context,
}: {
  readonly tab: DockTab;
  readonly kind: DockKind;
  readonly context: ThreadContext;
}) {
  return (
    <ErrorBoundary key={`${context.threadId}\n${tab.id}`}>
      <Suspense fallback={null}>
        <Body tab={tab} kind={kind} context={context} />
      </Suspense>
    </ErrorBoundary>
  );
}

function Body({
  tab,
  kind,
  context,
}: {
  readonly tab: DockTab;
  readonly kind: DockKind;
  readonly context: ThreadContext;
}) {
  const request = useRequest(context.threadId, tab.id);
  const threadId = context.threadId;
  const tabId = tab.id;
  const remember = useCallback(
    (patch: Readonly<Record<string, unknown>>) => rememberTab(threadId, tabId, patch),
    [threadId, tabId],
  );
  if (kind.extra !== null) {
    const Component = kind.extra.Component;
    return <Component tab={tab} context={context} request={request} remember={remember} />;
  }
  const Component = kind.seam.Component;
  return <Component context={context} active request={request} />;
}
