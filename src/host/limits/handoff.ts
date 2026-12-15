/**
 * Moving a thread's work to another installed tool: a new thread in the same
 * folder and scope, on that tool (with the model, and the effort, the person
 * picked there), opened with the brief of the thread as its first message.
 * The old thread keeps one line saying where the work went, with a link.
 */
import type { HandOffReason } from '../../shared/limits';
import { RpcError } from '../../shared/rpc/errors';
import type { SessionsService } from '../sessions/engine/service';
import { buildBrief, readItems, toolName } from './brief';
import type { limitsStrings } from './strings';

type Words = (typeof limitsStrings)['en'];

export interface HandOffParams {
  readonly threadId: string;
  readonly providerId: string;
  /** An option id of the target tool's model control; `null`: what it starts with. */
  readonly model: string | null;
  /** An option id of the target tool's effort-like control (for that model); `null`: its own. */
  readonly effort: string | null;
  readonly reason: HandOffReason;
}

export type HandOffSessions = Pick<
  SessionsService,
  'thread' | 'items' | 'providers' | 'isReady' | 'controls' | 'createThread' | 'send' | 'note'
>;

/** The target's control values for the model and effort asked for, by the target's own ids. */
export async function targetControls(
  sessions: Pick<SessionsService, 'controls'>,
  providerId: string,
  model: string | null,
  effort: string | null,
): Promise<Record<string, string>> {
  if (model === null && effort === null) return {};
  const values: Record<string, string> = {};
  const first = await sessions.controls({ providerId, values: {} });
  const modelControl = first.find((control) => control.role === 'model');
  if (model !== null) {
    if (modelControl === undefined || !modelControl.options.some((o) => o.id === model)) {
      throw new RpcError('limits.no_model', 'That tool does not offer this model');
    }
    values[modelControl.id] = model;
  }
  if (effort !== null) {
    // The effort a tool offers depends on its model: read them for the one picked.
    const list = model === null ? first : await sessions.controls({ providerId, values });
    const effortControl = list.find((control) => control.role === 'effort');
    if (effortControl?.options.some((o) => o.id === effort)) {
      values[effortControl.id] = effort;
    }
  }
  return values;
}

export async function handOff(
  sessions: HandOffSessions,
  words: Words,
  params: HandOffParams,
  onMoved: (threadId: string) => void,
): Promise<{ threadId: string }> {
  const source = sessions.thread({ id: params.threadId });
  if (source === null) throw new RpcError('limits.no_thread', 'That thread does not exist');
  // An agent moves to another tool as a whole (`agents.update`), never one of its threads.
  if (source.scope.kind === 'agent') {
    throw new RpcError('limits.agent', "An agent's conversation stays on its own tool");
  }
  if (params.providerId === source.providerId) {
    throw new RpcError('limits.same_tool', 'Pick another tool');
  }
  if (!sessions.isReady(params.providerId)) {
    throw new RpcError('limits.not_ready', 'That tool is not ready');
  }
  const controls = await targetControls(sessions, params.providerId, params.model, params.effort);
  const text = buildBrief({
    thread: source,
    items: readItems(sessions, params.threadId),
    from: await toolName(sessions, source.providerId, words),
    words,
    reason: params.reason === 'switch' ? 'switch' : 'limit',
  });
  const target = await sessions.createThread({
    scope: source.scope,
    cwd: source.cwd,
    providerId: params.providerId,
    controls,
    title: source.titleSource === 'placeholder' ? null : source.title,
    instructions: null,
  });
  await sessions.send({ threadId: target.id, text, attachments: [], whenBusy: 'queue' });
  onMoved(params.threadId);
  try {
    sessions.note(params.threadId, {
      level: 'info',
      code: 'handedOff',
      text: words.handedOff(await toolName(sessions, params.providerId, words)),
      resetsAt: null,
      subject: { kind: 'thread', id: target.id },
    });
  } catch {
    // The new thread exists either way.
  }
  return { threadId: target.id };
}
