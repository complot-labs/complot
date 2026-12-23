/** What a phone does with a thread: write in it, start one, mark it seen, change what it runs with. */
import { adopt, codeData, showThread } from '../../renderer/features/code/state';
import { sendDrawn } from '../../renderer/features/thread/items';
import { isBeingMade } from '../../shared/code';
import type { Project } from '../../shared/projects';
import type { Attachment, SessionControl, Thread } from '../../shared/sessions';
import { host } from '../host';
import { sayWhy } from '../parts/toast';

/** A message, with its words in the conversation in the next frame. False: it did not go. */
export async function sendToThread(
  threadId: string,
  text: string,
  attachments: readonly Attachment[],
): Promise<boolean> {
  const { threads, workspaces } = codeData.get();
  const thread = threads.get(threadId);
  const workspace = workspaces.get(threadId);
  if (thread === undefined) return false;
  try {
    if (workspace !== undefined && isBeingMade(workspace)) {
      // Its copy of the project is being made: it waits its turn behind the first message.
      await host.call('code.sendLater', { threadId, text, attachments });
      return true;
    }
    const rests =
      thread.state !== 'running' && thread.state !== 'waiting' && thread.queued.length === 0;
    await sendDrawn(threadId, { text, attachments }, rests, (ids) =>
      host.call('sessions.send', { threadId, text, attachments, whenBusy: 'auto', ...ids }),
    );
    return true;
  } catch (error) {
    sayWhy(error);
    return false;
  }
}

export function markSeen(threadId: string): void {
  showThread(threadId, { unread: false });
  host
    .call('sessions.updateThread', { ...KEEP, id: threadId, unread: false })
    .catch(() => undefined);
}
const KEEP = { title: null, controls: null, cwd: null, archived: null, unread: null } as const;

/** Another model, effort or mode for a thread, in the tool's own words. */
export function changeControl(thread: Thread, controlId: string, value: string): void {
  const controls = { ...thread.controls, [controlId]: value };
  showThread(thread.id, { controls });
  host
    .call('sessions.updateThread', { ...KEEP, id: thread.id, controls })
    .catch((error: unknown) => {
      showThread(thread.id, { controls: thread.controls });
      sayWhy(error);
    });
}

/**
 * The choices of a control a phone offers. What stops the tool from asking is set on the computer
 * alone; a thread that already has it shows it, and may leave it from here.
 */
export function offered(control: SessionControl): SessionControl['options'] {
  return control.options.filter(
    (option) => option.risk !== 'unrestricted' && option.unavailable === null,
  );
}

const LAST = 'complot.lastProject';
const LAST_TOOL = 'complot.lastTool';
const read = (key: string): string => {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
};
const keep = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // It begins with the first one next time.
  }
};
export const lastChosen = () => ({ project: read(LAST), tool: read(LAST_TOOL) });

export interface Start {
  readonly project: Project;
  readonly providerId: string;
  readonly controls: Readonly<Record<string, string>>;
  readonly text: string;
  readonly attachments: readonly Attachment[];
  /** `default`: the project was added a moment ago and its folder is still being read. */
  readonly workspace: 'worktree' | 'root' | 'default';
}

/** Starts a thread as the window does. Its id, or null when it did not start. */
export async function startThread(start: Start): Promise<string | null> {
  const { project, providerId, controls } = start;
  try {
    const { thread, workspace } = await host.call(
      'code.startThread',
      {
        projectId: project.id,
        workspace: start.workspace,
        baseRef: start.workspace === 'worktree' ? project.settings.baseBranch : null,
        providerId,
        controls,
        firstMessage: start.text,
        attachments: start.attachments,
      },
      { timeoutMs: 60_000 },
    );
    keep(LAST, project.id);
    keep(LAST_TOOL, providerId);
    adopt(thread, workspace);
    return thread.id;
  } catch (error) {
    sayWhy(error);
    return null;
  }
}
