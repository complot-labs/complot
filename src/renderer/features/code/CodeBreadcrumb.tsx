import { useEffect } from 'react';
import { useStrings } from '../../lib/i18n';
import { useSetting } from '../../lib/settings';
import { Breadcrumb } from '../../ui/Breadcrumb';
import { projectIdOf, titleOf } from './derive';
import { useCodeData, useView } from './state';
import { codeStrings } from './strings';

/** The window's own name: what the title is when no thread is open. */
const PRODUCT = 'Complot';

/**
 * The quiet path in the title bar: project, then thread. The window title
 * says the same while the Code section is the one on screen.
 */
export function CodeBreadcrumb() {
  const s = useStrings(codeStrings);
  const data = useCodeData();
  const view = useView();
  const section = useSetting('workspace.section');
  const thread = view.kind === 'thread' ? data.threads.get(view.threadId) : undefined;
  const workspace = thread === undefined ? undefined : data.workspaces.get(thread.id);
  const projectId = thread === undefined ? null : projectIdOf(thread, workspace);
  const project =
    projectId === null ? undefined : data.projects.find((entry) => entry.id === projectId);
  const title = thread === undefined ? null : titleOf(thread, workspace, s.newThread);

  useEffect(() => {
    if (section !== 'code') return;
    document.title = title === null ? PRODUCT : `${title} \u2014 ${PRODUCT}`;
    return () => {
      document.title = PRODUCT;
    };
  }, [section, title]);

  if (title === null) return null;
  return <Breadcrumb items={project === undefined ? [title] : [project.name, title]} />;
}
