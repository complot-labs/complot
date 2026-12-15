/**
 * The brief a hand-off sends to the next tool, assembled plainly from the
 * thread itself: the task (the first message), what was done (files edited
 * with their counts, commands run, the last answer), and what is left (the
 * message the limit interrupted, the queue). Nothing is invented and no tool
 * is asked to write it: every line comes from the thread.
 *
 * The same brief serves three moves, told apart by `reason`: a tool's limit
 * (`limit`), the person picking another tool's model in a conversation
 * (`switch`, sent as the new thread's first message) and an agent moved to
 * another tool (`agent`, given to its next session as instructions).
 */
import type { Translation } from '../../shared/i18n';
import type { Item, Thread } from '../../shared/sessions';
import type { SessionsService } from '../sessions/engine/service';
import type { limitsStrings } from './strings';

type Words = Translation<(typeof limitsStrings)['en']>;

export type BriefReason = 'limit' | 'switch' | 'agent';

const TASK = 2000;
const LAST = 1200;
const LEFT = 1200;
const FILES = 30;

function clip(text: string, max: number): string {
  const trimmed = text.trim();
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`;
}

export interface BriefInput {
  readonly thread: Thread;
  /** The thread's items, oldest first (as many as were read). */
  readonly items: readonly Item[];
  /** The tool's product name, as its maker writes it. */
  readonly from: string;
  readonly words: Words;
  /** Why the work moves; `limit` when left out. */
  readonly reason?: BriefReason;
}

function intro(reason: BriefReason, from: string, words: Words): string {
  if (reason === 'switch') return words.briefIntroSwitch(from);
  if (reason === 'agent') return words.briefIntroAgent(from);
  return words.briefIntro(from);
}

export function buildBrief({ thread, items, from, words, reason = 'limit' }: BriefInput): string {
  const users = items.filter(
    (item): item is Extract<Item, { kind: 'user' }> => item.kind === 'user',
  );
  const task = users[0]?.text ?? '';
  const lastUser = users.at(-1);

  const edits = new Map<string, { added: number; removed: number }>();
  let commands = 0;
  for (const item of items) {
    if (item.kind !== 'tool') continue;
    const detail = item.tool.detail;
    if (detail?.type === 'edit' && item.tool.status === 'done') {
      const before = edits.get(detail.path) ?? { added: 0, removed: 0 };
      edits.set(detail.path, {
        added: before.added + detail.added,
        removed: before.removed + detail.removed,
      });
    } else if (detail?.type === 'command' && item.tool.status !== 'denied') {
      commands++;
    }
  }
  const lastText = [...items]
    .reverse()
    .find((item): item is Extract<Item, { kind: 'text' }> => item.kind === 'text');

  const parts: string[] = [intro(reason, from, words)];
  if (task.trim() !== '') parts.push(`## ${words.briefTask}\n\n${clip(task, TASK)}`);

  const done: string[] = [];
  for (const [path, counts] of [...edits].slice(0, FILES)) {
    done.push(`- ${words.briefEdited(path, counts.added, counts.removed)}`);
  }
  if (edits.size > FILES) done.push(`- …`);
  if (commands > 0) done.push(`- ${words.briefCommands(commands)}`);
  parts.push(`## ${words.briefDone}\n\n${done.length > 0 ? done.join('\n') : words.briefNothing}`);
  if (lastText !== undefined && lastText.text.trim() !== '') {
    parts.push(`## ${words.briefLast}\n\n${clip(lastText.text, LAST)}`);
  }

  const left: string[] = [];
  // The last message, unless it is the task itself: under a limit it is what was cut short;
  // after a switch it is only the last thing asked, which may already be answered.
  if (lastUser !== undefined && lastUser !== users[0] && lastUser.text.trim() !== '') {
    left.push(clip(lastUser.text, LEFT));
  }
  if (left.length > 0) {
    const heading = reason === 'limit' ? words.briefLeft : words.briefAsked;
    parts.push(`## ${heading}\n\n${left.join('\n\n')}`);
  }
  if (thread.queued.length > 0) {
    const queued = thread.queued.map((message) => `- ${clip(message.text, 400)}`).join('\n');
    parts.push(`## ${words.briefQueued}\n\n${queued}`);
  }
  if (edits.size > 0) parts.push(words.briefCheck);
  // A conversation moved by choice may be done: the next tool waits to be asked, it does not redo.
  if (reason === 'switch') parts.push(words.briefWait);
  return parts.join('\n\n');
}

/** The thread's items, oldest first: up to `pages` pages from the latest backwards. */
export function readItems(
  sessions: Pick<SessionsService, 'items'>,
  threadId: string,
  pages = 5,
): Item[] {
  const out: Item[][] = [];
  let before: number | null = null;
  for (let page = 0; page < pages; page++) {
    const result = sessions.items({ threadId, beforeSeq: before, limit: 200 });
    out.unshift([...result.items]);
    const first = result.items[0];
    if (!result.hasMore || first === undefined) break;
    before = first.seq;
  }
  return out.flat();
}

/** The name a tool goes by in the app; the words' "another tool" when it is not known. */
export async function toolName(
  sessions: Pick<SessionsService, 'providers'>,
  providerId: string,
  words: Words,
): Promise<string> {
  const list = await sessions.providers();
  return list.find((provider) => provider.id === providerId)?.name ?? words.unknownTool;
}

/**
 * The brief of a thread as it stands, read from the sessions engine; `null`
 * when the thread does not exist or nothing was said in it yet.
 */
export async function threadBrief(
  sessions: Pick<SessionsService, 'thread' | 'items' | 'providers'>,
  threadId: string,
  words: Words,
  reason: BriefReason,
): Promise<string | null> {
  const thread = sessions.thread({ id: threadId });
  if (thread === null) return null;
  const items = readItems(sessions, threadId);
  if (!items.some((item) => item.kind === 'user' || item.kind === 'text')) return null;
  return buildBrief({
    thread,
    items,
    from: await toolName(sessions, thread.providerId, words),
    words,
    reason,
  });
}
