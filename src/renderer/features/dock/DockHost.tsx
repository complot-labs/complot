import { type KeyboardEvent, useEffect, useMemo, useRef } from 'react';
import { useStrings } from '../../lib/i18n';
import { EmptyState } from '../../ui/EmptyState';
import { panelFill, type ThreadContext, usePanelFill } from '../code/workbench';
import { PanelHead } from '../shell/SidePanelFrame';
import { findKind, kindInfos, useKinds } from './kinds';
import { activeTab, reconcile, visibleTabs } from './model';
import { useLayout } from './store';
import { dockStrings } from './strings';
import { TabBody } from './TabBody';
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
  /** What stands among the terminals is open already: `+` does not offer another. */
  const away = useMemo(
    () => new Set(layout?.tabs.filter((tab) => tab.out === true).map((tab) => tab.kind)),
    [layout],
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
          away={away}
        />
      </PanelHead>
      <div
        id="dock-body"
        className="dock-body"
        data-dock-panel=""
        role="tabpanel"
        aria-labelledby={front === null ? undefined : tabDomId(front.id)}
        data-tab={front?.id}
        onKeyDown={onKeyDown}
      >
        {layout === undefined ? null : front === null || kind === undefined ? (
          <EmptyState line={s.nothingOpen} />
        ) : (
          <TabBody
            key={`${context.threadId}\n${front.id}`}
            tab={front}
            kind={kind}
            context={context}
          />
        )}
      </div>
    </>
  );
}
