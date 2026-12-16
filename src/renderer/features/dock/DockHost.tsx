import { type KeyboardEvent, Suspense, useCallback, useEffect, useMemo, useRef } from 'react';
import type { DockTab } from '../../../shared/dock';
import { useStrings } from '../../lib/i18n';
import { EmptyState } from '../../ui/EmptyState';
import { panelFill, type ThreadContext, usePanelFill } from '../code/workbench';
import { ErrorBoundary } from '../shell/ErrorBoundary';
import { PanelHead } from '../shell/SidePanelFrame';
import { rememberTab } from './actions';
import { type DockKind, findKind, kindInfos, useKinds } from './kinds';
import { activeTab, reconcile, visibleTabs } from './model';
import { useLayout, useRequest } from './store';
import { dockStrings } from './strings';
import { TabStrip, tabDomId } from './TabStrip';
import './dock.css';

/**
 * The body of the Code section's side panel: the tab strip (drawn in the
 * panel's head) and the one tab in front. A tab that is not in front is not
 * mounted: it draws nothing, holds no canvas and runs no timer.
 */
export default function DockHost({ context }: { readonly context: ThreadContext }) {
  const s = useStrings(dockStrings);
  const kinds = useKinds();
  const raw = useLayout(context.threadId);
  const infos = useMemo(() => kindInfos(kinds, context), [kinds, context]);
  const layout = useMemo(
    () => (raw === undefined ? undefined : reconcile(raw, infos)),
    [raw, infos],
  );
  const tabs = useMemo(
    () => (layout === undefined ? [] : visibleTabs(layout, infos)),
    [layout, infos],
  );
  const front = layout === undefined ? null : activeTab(layout, infos);
  const kind = front === null ? undefined : findKind(kinds, front.kind);
  const threadId = context.threadId;
  const filled = usePanelFill(threadId);
  const frontKind = front?.kind ?? null;

  // Only a terminal takes the whole area: another tab in front, or the panel closing, gives the
  // conversation back.
  useEffect(() => {
    if (layout !== undefined && frontKind !== 'terminal') panelFill.set(threadId, false);
  }, [layout, frontKind, threadId]);
  const shown = useRef(threadId);
  shown.current = threadId;
  useEffect(() => () => panelFill.set(shown.current, false), []);
  // Esc gives it back too, unless the shell takes it.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape' || !filled || event.defaultPrevented) return;
    if (event.target instanceof Element && event.target.closest('.xterm') !== null) return;
    panelFill.set(threadId, false);
  };

  return (
    <>
      <PanelHead>
        <TabStrip
          context={context}
          tabs={tabs}
          activeId={front?.id ?? null}
          kinds={kinds}
          infos={infos}
        />
      </PanelHead>
      <div
        id="dock-body"
        className="dock-body"
        role="tabpanel"
        aria-labelledby={front === null ? undefined : tabDomId(front.id)}
        data-tab={front?.id}
        onKeyDown={onKeyDown}
      >
        {layout === undefined ? null : front === null || kind === undefined ? (
          <EmptyState line={s.nothingOpen} />
        ) : (
          <ErrorBoundary key={`${context.threadId}\n${front.id}`}>
            <Suspense fallback={null}>
              <TabBody tab={front} kind={kind} context={context} />
            </Suspense>
          </ErrorBoundary>
        )}
      </div>
    </>
  );
}

function TabBody({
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
    const Body = kind.extra.Component;
    return <Body tab={tab} context={context} request={request} remember={remember} />;
  }
  const Body = kind.seam.Component;
  return <Body context={context} active request={request} />;
}
