/**
 * The brief a hand-off sends to the next tool, assembled plainly from the
 * thread itself: the task (the first message), what was done (files edited
 * with their counts, commands run, the last answer), and what is left (the
 * message the limit interrupted, the queue). Nothing is invented and no tool
 * is asked to write it: every line comes from the thread.
 */
import type { Translation } from '../../shared/i18n';
import type { Item, Thread } from '../../shared/sessions';
import type { limitsStrings } from './strings';

type Words = Translation<(typeof limitsStrings)['en']>;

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
}

export function buildBrief({ thread, items, from, words }: BriefInput): string {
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

  const parts: string[] = [words.briefIntro(from)];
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
  // The message the limit cut short: the last one, unless it is the task itself.
  if (lastUser !== undefined && lastUser !== users[0] && lastUser.text.trim() !== '') {
    left.push(clip(lastUser.text, LEFT));
  }
  if (left.length > 0) parts.push(`## ${words.briefLeft}\n\n${left.join('\n\n')}`);
  if (thread.queued.length > 0) {
    const queued = thread.queued.map((message) => `- ${clip(message.text, 400)}`).join('\n');
    parts.push(`## ${words.briefQueued}\n\n${queued}`);
  }
  if (edits.size > 0) parts.push(words.briefCheck);
  return parts.join('\n\n');
}
