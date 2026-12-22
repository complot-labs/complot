import { host } from '../../lib/host';
import { isDesk, panel, type ThreadContext } from '../code/workbench';
import { openTab, showTab } from './actions';
import { deskDoor } from './door';
import { putSession } from './terminal/sessions';

/** What a tab of the panel runs for the person: a script of the project, or a command line. */
export interface SeenRun {
  /** The project's folder. */
  readonly root: string;
  readonly what: { readonly script: string } | { readonly command: string; readonly title: string };
}

/**
 * Runs something where the person sees it and can stop it: in a terminal tab of the thread's own
 * panel, or, beside a project's terminals, in one more of them. `front`: the tab that asked and
 * stays in front; null when what runs is watched where it runs. Returns the terminal session.
 */
export async function runInSight(
  context: ThreadContext,
  { root, what }: SeenRun,
  front: string | null,
): Promise<string> {
  if (isDesk(context) && context.projectId !== null) {
    let command = 'command' in what ? what.command : null;
    if (command === null && 'script' in what) {
      const scripts = await host.call('terminal.scripts', { root });
      command = scripts.find((item) => item.name === what.script)?.command ?? null;
    }
    if (command === null) throw new Error('the project has no such script');
    const opened = await host.call('desk.open', {
      projectId: context.projectId,
      tool: null,
      command,
    });
    if (opened.terminalId === null) throw new Error('the terminal did not start');
    return opened.terminalId;
  }
  const owner = context.threadId;
  const info =
    'script' in what
      ? await host.call('terminal.runScript', { root, name: what.script, owner })
      : await host.call('terminal.create', { cwd: root, ...what, owner });
  // Known before its tab is: one that shows a shell nobody heard of starts another in its place.
  putSession(info);
  openTab(context, 'terminal', { sessions: [info.id] }, { intent: null });
  if (front !== null) showTab(context, front, null);
  return info.id;
}

/** Brings the terminal of a session to the front: a tab of the thread's panel, or on the screen of terminals. */
export function showRun(context: ThreadContext, sessionId: string): void {
  if (isDesk(context)) deskDoor()?.terminal(sessionId);
  else panel.open({ kind: 'terminal', sessionId }, context);
}
