import { useEffect } from 'react';
import { host } from '../../lib/host';
import { registerDock } from '../dock';
import { shell, useSectionVisible } from '../shell';
import './code.css';
import './commands';
import './snapshots';
import { CodeBreadcrumb } from './CodeBreadcrumb';
import { CompareScreen } from './compare/CompareScreen';
import { followGroups } from './compare/store';
import { EarlierSessions } from './EarlierSessions';
import { CodeFoot, useCodeOpeners } from './services';
import { followHost, useView } from './state';
import { ThreadScreen } from './ThreadScreen';
import { TurnChangesDialog } from './TurnChangesDialog';

// The path in the title bar is this section's: it is handed to the shell when the section loads.
shell.registerSection({ id: 'code', breadcrumb: CodeBreadcrumb, sidebarFoot: CodeFoot });

/** The Code section's content card: the thread on screen, or the thread that has not started. */
export function CodeMain() {
  followHost();
  followGroups();
  useCodeOpeners();
  const view = useView();
  // The side panel's tabs (files, terminal, browser) belong to this section.
  useEffect(registerDock, []);
  const visible = useSectionVisible('code');

  // Coming back to the window: unread marks and change counts are read again.
  useEffect(() => {
    if (!visible) return;
    const refresh = (): void => {
      host.call('sessions.windowFocused').catch(() => undefined);
      host.call('code.refreshChanges').catch(() => undefined);
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [visible]);

  return (
    <>
      {view.kind === 'group' ? <CompareScreen groupId={view.groupId} /> : <ThreadScreen />}
      <TurnChangesDialog />
      <EarlierSessions />
    </>
  );
}
