/**
 * A Code thread goes on in place with another installed tool, or another model of its own
 * (`limits.moveThread`): the same thread, so the same folder, worktree and branch, files,
 * checkpoints, queue, plan, sub-agents and pictures, every item still there. The engine writes
 * the one quiet line ("Now on <tool> · <model>") and gives the new tool's first session the
 * conversation so far (`sessions_carry`), with where the work stands (`code/carry.ts`). A turn
 * that runs finishes where it began; the change comes with the next message.
 *
 * Each tool keeps its own words and its own access. A mode is never carried from one tool to
 * another (a careful mode must never become another tool's open one): the thread takes, for
 * every access control of the new tool, the value last chosen for THAT tool in the same project
 * (the latest other thread of the project on it), never an unrestricted one; else the tool's own
 * default. The effort is the one last set with the model picked, else that model's own. A mode
 * of the effort that is on (`ControlOption.mode`) goes with the thread to a model of the same
 * tool that offers it: it is the thread's, not a level kept with a model.
 */
import type { ModelEfforts } from '../../shared/composer';
import { RpcError } from '../../shared/rpc/errors';
import { isModeValue, type SessionControl, type Thread } from '../../shared/sessions';
import type { SessionsService } from '../sessions/engine/service';
import { targetControls } from './handoff';

export interface MoveParams {
  readonly threadId: string;
  readonly providerId: string;
  /** An option id of the target's model control; `null`: the thread's own, or the tool's. */
  readonly model: string | null;
  /** An option id of the target's effort-like control; `null`: remembered with the model. */
  readonly effort: string | null;
}

export type MoveSessions = Pick<
  SessionsService,
  'thread' | 'threads' | 'isReady' | 'controls' | 'moveThread'
>;

const usable = (control: SessionControl, value: string | undefined): value is string =>
  value !== undefined &&
  control.options.some((option) => option.id === value && option.unavailable === null);

/** A value that leaves the sandbox or stops asking is never set by a move. */
const unrestricted = (control: SessionControl, value: string): boolean =>
  control.options.some((option) => option.id === value && option.risk === 'unrestricted');

/**
 * The target tool's access, its own: what the person last chose for it in this project (the
 * latest other thread of the same scope on it), never an unrestricted value; else its default.
 * Never the moving thread's value under the same id: another tool's word, another tool's risk.
 */
function accessOf(
  list: readonly SessionControl[],
  latest: Thread | undefined,
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const control of list) {
    if (control.role !== 'access') continue;
    const chosen = latest?.controls[control.id];
    values[control.id] =
      usable(control, chosen) && !unrestricted(control, chosen)
        ? chosen
        : control.defaultValue !== ''
          ? control.defaultValue
          : control.value;
  }
  return values;
}

export async function moveThread(
  sessions: MoveSessions,
  params: MoveParams,
  efforts: () => ModelEfforts,
  onMoved: (threadId: string) => void,
): Promise<Thread> {
  const source = sessions.thread({ id: params.threadId });
  if (source === null) throw new RpcError('limits.no_thread', 'That thread does not exist');
  // An agent moves to another tool as a whole (`agents.update`), its conversations with it.
  if (source.scope.kind === 'agent') {
    throw new RpcError('limits.agent', "An agent's conversation moves with its agent");
  }
  if (sessions.moveThread === undefined) {
    throw new RpcError('limits.no_move', 'This thread cannot change its tool here');
  }
  const sameTool = params.providerId === source.providerId;
  if (!sameTool && !sessions.isReady(params.providerId)) {
    throw new RpcError('limits.not_ready', 'That tool is not ready');
  }
  const controls = await targetControls(sessions, params.providerId, params.model, params.effort);
  // The effort last set with the model picked, where that model offers it.
  if (params.model !== null && params.effort === null) {
    const remembered = efforts()[params.providerId]?.[params.model];
    const list = await sessions.controls({ providerId: params.providerId, values: controls });
    const effort = list.find((control) => control.role === 'effort');
    // The thread's mode, where the model picked offers it too: the engine keeps what it held.
    const held =
      sameTool && effort !== undefined && isModeValue(effort, source.controls[effort.id]);
    if (effort !== undefined && !held) {
      if (usable(effort, remembered) && !isModeValue(effort, remembered)) {
        controls[effort.id] = remembered;
      } else if (!sameTool && effort.defaultValue !== '') {
        controls[effort.id] = effort.defaultValue;
      }
    }
  }
  if (!sameTool) {
    const latest = [
      ...sessions.threads({ scope: source.scope, archived: false }),
      ...sessions.threads({ scope: source.scope, archived: true }),
    ]
      .filter((thread) => thread.id !== source.id && thread.providerId === params.providerId)
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];
    const list = await sessions.controls({ providerId: params.providerId, values: controls });
    Object.assign(controls, accessOf(list, latest));
  }
  const moved = await sessions.moveThread({
    id: source.id,
    providerId: params.providerId,
    controls,
  });
  onMoved(source.id);
  return moved;
}
