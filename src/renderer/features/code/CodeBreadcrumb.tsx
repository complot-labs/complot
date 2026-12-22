import { useEffect } from 'react';
import { useStrings } from '../../lib/i18n';
import { useSetting } from '../../lib/settings';
import { Breadcrumb } from '../../ui/Breadcrumb';
import { useNamedByHeader } from '../shell';
import { boardStrings } from './board/strings';
import { groupTitle } from './compare/model';
import { useGroups } from './compare/store';
import { projectIdOf, titleOf } from './derive';
import { useCodeData, useView } from './state';
import { codeStrings } from './strings';

/** The window's own name: what the title is when no thread is open. */
const PRODUCT = 'Complot';

/**
 * The quiet path in the title bar: project, then thread, for a screen that has no header of its
 * own. While a header is on screen the centre is empty: the title is in the header and the
 * project under the message box, and a name is written once per screen. The window title names
 * the thread while the Code section is the one on screen.
 */
export function CodeBreadcrumb() {
  const s = useStrings(codeStrings);
  const board = useStrings(boardStrings);
  const data = useCodeData();
  const view = useView();
  const section = useSetting('workspace.section');
  const groups = useGroups();
  const group = view.kind === 'group' ? groups.get(view.groupId) : undefined;
  const thread = view.kind === 'thread' ? data.threads.get(view.threadId) : undefined;
  const workspace = thread === undefined ? undefined : data.workspaces.get(thread.id);
  const projectId =
    group !== undefined
      ? group.projectId
      : thread === undefined
        ? null
        : projectIdOf(thread, workspace);
  const project =
    projectId === null ? undefined : data.projects.find((entry) => entry.id === projectId);
  const title =
    group !== undefined
      ? groupTitle(group, data.threads, s.newThread)
      : view.kind === 'board'
        ? board.inProgress
        : thread === undefined
          ? null
          : titleOf(thread, workspace, s.newThread);
  const headed = useNamedByHeader('code');

  useEffect(() => {
    if (section !== 'code') return;
    document.title = title === null ? PRODUCT : `${title} \u2014 ${PRODUCT}`;
    return () => {
      document.title = PRODUCT;
    };
  }, [section, title]);

  if (title === null || headed) return null;
  return <Breadcrumb items={project === undefined ? [title] : [project.name, title]} />;
}
