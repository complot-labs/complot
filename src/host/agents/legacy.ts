/**
 * Messages the engine stored before every message it writes carried a full
 * origin: a task handed over, an answer, a message between agents, a room's
 * turn, a briefing request, the app's greeting. Their text has the shape the
 * engine gave it then (`framing.ts` still writes the same sentences), so the
 * origin can be told from it once, here, when the host first starts with
 * this version. Nothing else reads a message's text to know what it is.
 */
import type { Delegation } from '../../shared/agents';
import type { Item, MessageOrigin } from '../../shared/sessions';

type UserItem = Extract<Item, { kind: 'user' }>;

/** What the engine's own records say about an older message. */
export interface LegacyLookups {
  delegation(id: string): Delegation | null;
  /** The message one agent sent another into this conversation with this text. */
  messageId(threadId: string, text: string): string | null;
  /** The room a member's conversation answers in. */
  roomOfThread(threadId: string): string | null;
  /** The room's message with this text and author (`null`: the person). */
  roomMessageId(roomId: string, text: string, agentId: string | null): string | null;
  /** The person's answer to a question. */
  answerOf(questionId: string): string | null;
  /** The briefing a turn of this conversation wrote. */
  briefingOfTurn(threadId: string, turnId: string): string | null;
}

/** The first message the app sent a new agent, in each language it was written in. */
const GREETINGS: ReadonlySet<string> = new Set([
  'Hello. Introduce yourself in a sentence or two, then ask me the first thing you need to know to get started.',
  'Hola. Preséntate en una o dos frases y luego pregúntame lo primero que necesitas saber para empezar.',
]);

const ID = '([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})';
const TASK_TAIL = new RegExp(
  `\\n\\n\\([^\\n]* leads the agents here and assigned you this task\\. Your final message in this turn goes back to [^\\n]* as your answer\\. Delegation ${ID}\\.\\)$`,
);
const ANSWER_HEAD = new RegExp(
  `^[^\\n]* answered the task you assigned \\(delegation ${ID}\\):\\n`,
);
const FAILURE_HEAD = new RegExp(
  `^[^\\n]* could not finish the task you assigned \\(delegation ${ID}\\):\\n`,
);
const MESSAGE =
  /^[^\n]* \(another agent here\) sends you this:\n\n([\s\S]*)\n\nYour final message in this turn is passed back to [^\n]* as your reply\.$/;
const REPLY = /^Reply from [^\n]*:\n\n([\s\S]*)$/;
const REPLY_FAILED = /^[^\n]* could not reply \([\s\S]*\)\.$/;
const ROOM_HEAD = /^Room "(.*)"\. Members: /;
const ROOM_PERSON = 'The person wrote to the room:';
const ROOM_MENTION = /^(.*) mentioned you in the room:$/;
const ROOM_TAIL = 'Your final message in this turn';
const BRIEFING = 'Write a short briefing in three parts: Done, Needs you, Next.';

/** The quoted part after the first blank line, unquoted. */
function unquotedAfterBlank(text: string): string {
  const at = text.indexOf('\n\n');
  const rest = at < 0 ? '' : text.slice(at + 2);
  const said = rest
    .split('\n')
    .map((line) => line.replace(/^> ?/, ''))
    .join('\n');
  return said === '(no text)' ? '' : said;
}

/** What a member was woken with in a room: its name, who wrote (`null`: the person) and the words. */
export function roomWake(
  text: string,
): { readonly room: string; readonly from: string | null; readonly said: string } | null {
  const lines = text.split(/\r?\n/);
  const head = ROOM_HEAD.exec(lines[0] ?? '');
  if (head === null) return null;
  // The room so far is quoted, every line of it: the first line that is not a quote ends it.
  let at = 2;
  while (at < lines.length && (lines[at] ?? '').startsWith('>')) at += 1;
  if (lines[at] !== '') return null;
  const marker = lines[at + 1] ?? '';
  let end = lines.length - 1;
  while (end > at + 1 && !(lines[end] ?? '').startsWith(ROOM_TAIL)) end -= 1;
  if (end <= at + 1) return null;
  const body = lines.slice(at + 2, lines[end - 1] === '' ? end - 1 : end);
  const room = head[1] ?? '';
  if (marker === ROOM_PERSON) return { room, from: null, said: body.join('\n').trim() };
  const mention = ROOM_MENTION.exec(marker);
  if (mention === null) return null;
  return {
    room,
    from: mention[1] ?? '',
    said: body
      .map((line) => line.replace(/^> ?/, ''))
      .join('\n')
      .trim(),
  };
}

/**
 * The origin an older message should carry, from its text and the engine's
 * records; `null` when it already has one, or is the person's own.
 */
export function legacyOrigin(
  item: UserItem,
  threadId: string,
  look: LegacyLookups,
): MessageOrigin | null {
  const origin = item.origin ?? null;
  const text = item.text;

  if (origin?.kind === 'answer') {
    if (origin.said !== undefined && origin.said !== null) return null;
    const said = look.answerOf(origin.questionId);
    return said === null ? null : { ...origin, said };
  }

  // The request is the instruction, a blank line, this sentence as a line of its own, a blank
  // line and the facts.
  const lines = text.split(/\r?\n/);
  const briefing = lines.some(
    (line, i) => i >= 2 && line.startsWith(BRIEFING) && lines[i - 1] === '' && lines[i + 1] === '',
  );
  if (briefing && (origin === null || origin.kind === 'routine')) {
    const briefingId = item.turnId === null ? null : look.briefingOfTurn(threadId, item.turnId);
    return {
      kind: 'briefing',
      briefingId: briefingId ?? '',
      routineId: origin?.kind === 'routine' ? origin.routineId : null,
    };
  }

  const wake = origin === null || origin.kind === 'agent' ? roomWake(text) : null;
  if (wake !== null) {
    const roomId = look.roomOfThread(threadId);
    const agentId = origin?.kind === 'agent' ? origin.agentId : null;
    return {
      kind: 'room',
      roomId: roomId ?? '',
      room: wake.room,
      messageId: roomId === null ? null : look.roomMessageId(roomId, wake.said, agentId),
      agentId,
      name: origin?.kind === 'agent' ? origin.name : null,
      said: wake.said,
    };
  }

  if (origin === null) {
    return GREETINGS.has(text.trim()) ? { kind: 'greeting' } : null;
  }
  if (origin.kind !== 'agent' || (origin.about !== undefined && origin.about !== null)) {
    return null;
  }

  const task = TASK_TAIL.exec(text);
  if (task !== null) {
    const id = task[1] ?? '';
    return {
      ...origin,
      about: { kind: 'delegation', id, direction: 'task' },
      said: text.slice(0, task.index),
    };
  }
  const answer = ANSWER_HEAD.exec(text);
  if (answer !== null) {
    const id = answer[1] ?? '';
    const record = look.delegation(id);
    return {
      ...origin,
      about: { kind: 'delegation', id, direction: 'answer' },
      said: record?.reply ?? unquotedAfterBlank(text),
    };
  }
  const failure = FAILURE_HEAD.exec(text);
  if (failure !== null) {
    const id = failure[1] ?? '';
    return {
      ...origin,
      about: { kind: 'delegation', id, direction: 'failure' },
      said: look.delegation(id)?.toolError ?? null,
    };
  }
  const message = MESSAGE.exec(text);
  if (message !== null) {
    const said = message[1] ?? '';
    return {
      ...origin,
      about: { kind: 'message', id: look.messageId(threadId, said), direction: 'message' },
      said,
    };
  }
  const reply = REPLY.exec(text);
  if (reply !== null) {
    const said = reply[1] ?? '';
    return {
      ...origin,
      about: { kind: 'message', id: null, direction: 'reply' },
      said: said === '(no text)' ? '' : said,
    };
  }
  if (REPLY_FAILED.test(text)) {
    return { ...origin, about: { kind: 'message', id: null, direction: 'failure' }, said: null };
  }
  return null;
}
