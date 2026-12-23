import type { DeskTerminal, OpenDeskTerminal } from '../../../shared/desk';
import { host } from '../../lib/host';
import { isDesk, panel, type ThreadContext } from '../code/workbench';
import { openTab, showTab } from './actions';
import { deskDoor } from './door';
import { putSession } from './terminal/sessions';
import { samePath } from './viewer/paths';

/** What a tab of the panel runs for the person: a script of the project, or a command line. */
export interface SeenRun {
  /** The project's folder. */
  readonly root: string;
  readonly what: { readonly script: string } | { readonly command: string; readonly title: string };
}

/** A shell is there in a second or two; past this it is not coming. */
const STARTS_MS = 30_000;

/**
 * Opens a terminal among the others and waits for its session: the host answers before its shell
 * is there, and says so when it is, or when it did not start.
 */
function startTerminal(asked: OpenDeskTerminal): Promise<string> {
  return new Promise((resolve, reject) => {
    /** What was said before the answer that tells which one it is. */
    const early = new Map<string, DeskTerminal>();
    let id: string | null = null;
    const end = (done: () => void): void => {
      offChanged();
      offRemoved();
      clearTimeout(timer);
      done();
    };
    const fail = (): void => end(() => reject(new Error('the terminal did not start')));
    const look = (terminal: DeskTerminal): void => {
      const session = terminal.terminalId;
      if (session !== null) end(() => resolve(session));
      else if (terminal.state === 'asleep') fail();
    };
    const offChanged = host.on('desk.changed', (terminal) => {
      if (id === null) early.set(terminal.id, terminal);
      else if (terminal.id === id) look(terminal);
    });
    const offRemoved = host.on('desk.removed', (gone) => {
      if (gone.id === id) fail();
    });
    const timer = setTimeout(fail, STARTS_MS);
    host.call('desk.open', asked).then(
      (opened) => {
        id = opened.id;
        look(early.get(id) ?? opened);
      },
      (error: unknown) => end(() => reject(error)),
    );
  });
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
    const { projectId } = context;
    // In a terminal's own copy it runs there too: the host knows that folder by the terminal.
    const all = await host.call('desk.list');
    const there = all.find(
      (one) => one.projectId === projectId && one.branch !== null && samePath(one.cwd, root),
    );
    const beside = there === undefined ? {} : { beside: there.id };
    return startTerminal({ projectId, tool: null, command, ...beside });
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
