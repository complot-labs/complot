import { useEffect, useState } from 'react';
import { SECTIONS, type Section } from '../../../shared/workspace';
import { useSetting } from '../../lib/settings';
import { workspaces } from '../../registries/workspaces';
import { TitleBar } from './TitleBar';

/**
 * Title bar over the active section's workspace: the sidebar on the window
 * layer and the main area as the content card. A section is mounted the first
 * time it is shown and then stays mounted (hidden), so switching back finds it
 * exactly as it was. Below the narrow width the sidebar overlays the card.
 */
export function Shell() {
  const active = useSetting('workspace.section');
  const collapsed = useSetting('workspace.sidebarCollapsed');
  const [visited, setVisited] = useState<ReadonlySet<Section>>(() => new Set([active]));

  useEffect(() => {
    setVisited((previous) => (previous.has(active) ? previous : new Set([...previous, active])));
  }, [active]);

  return (
    <div className="flex h-full flex-col">
      <TitleBar />
      <div className="@container relative flex min-h-0 flex-1">
        {SECTIONS.filter((section) => visited.has(section)).map((section) => {
          const { Sidebar, Main } = workspaces[section];
          return (
            <section
              key={section}
              id={`section-${section}`}
              role="tabpanel"
              aria-labelledby={`section-tab-${section}`}
              data-section={section}
              hidden={section !== active}
              className="flex min-h-0 min-w-0 flex-1"
            >
              <aside
                hidden={collapsed}
                className="flex w-(--sidebar-w) shrink-0 flex-col @max-narrow:absolute @max-narrow:inset-y-0 @max-narrow:start-0 @max-narrow:z-10 @max-narrow:bg-window @max-narrow:hairline-r"
              >
                <Sidebar />
              </aside>
              <main
                className={`mb-(--card-gap) me-(--card-gap) flex min-w-0 flex-1 flex-col rounded-xl bg-surface hairline ${collapsed ? 'ms-(--card-gap)' : '@max-narrow:ms-(--card-gap)'}`}
              >
                <Main />
              </main>
            </section>
          );
        })}
      </div>
    </div>
  );
}
