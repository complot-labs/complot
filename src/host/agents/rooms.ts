import type { Room, RoomMessage, RoomNoticeCode } from '../../shared/agents';
import type { Attachment } from '../../shared/sessions';
import { type Database, transaction } from '../kernel/database';

/** A room as stored: the host the person picked; the one that answers is worked out on reading. */
export interface RoomRecord {
  readonly id: string;
  readonly name: string;
  readonly memberIds: readonly string[];
  readonly pickedHostId: string | null;
  readonly createdAt: number;
  readonly updatedAt: number;
}

/** A message as stored: with how deep in a chain of agents mentioning agents it is. */
export interface RoomMessageRecord extends RoomMessage {
  readonly depth: number;
}

interface RoomRow {
  id: string;
  name: string;
  members: string;
  host_id: string | null;
  created_at: number;
  updated_at: number;
}

interface MessageRow {
  id: string;
  room_id: string;
  seq: number;
  kind: string;
  agent_id: string | null;
  name: string | null;
  text: string;
  mentions: string;
  reply_to: string | null;
  thread_id: string | null;
  item_id: string | null;
  turn_id: string | null;
  code: string | null;
  resets_at: number | null;
  depth: number;
  at: number;
  attachments: string | null;
}

const toRecord = (row: RoomRow): RoomRecord => ({
  id: row.id,
  name: row.name,
  memberIds: JSON.parse(row.members) as string[],
  pickedHostId: row.host_id,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const toMessage = (row: MessageRow): RoomMessageRecord => ({
  id: row.id,
  roomId: row.room_id,
  seq: row.seq,
  kind: row.kind === 'notice' ? 'notice' : 'message',
  agentId: row.agent_id,
  name: row.name,
  text: row.text,
  mentions: JSON.parse(row.mentions) as string[],
  replyTo: row.reply_to,
  threadId: row.thread_id,
  itemId: row.item_id,
  turnId: row.turn_id,
  code: row.code as RoomNoticeCode | null,
  resetsAt: row.resets_at,
  depth: row.depth,
  at: row.at,
  ...(row.attachments === null
    ? {}
    : { attachments: JSON.parse(row.attachments) as readonly Attachment[] }),
});

/** The message without what only the engine needs. */
export function publicMessage(record: RoomMessageRecord): RoomMessage {
  const { depth: _depth, ...message } = record;
  return message;
}

/** Who answers a message that mentions no one. */
export function hostOf(record: RoomRecord, chiefId: string | null): string {
  if (chiefId !== null && record.memberIds.includes(chiefId)) return chiefId;
  if (record.pickedHostId !== null && record.memberIds.includes(record.pickedHostId)) {
    return record.pickedHostId;
  }
  return record.memberIds[0] as string;
}

export function toRoom(record: RoomRecord, chiefId: string | null): Room {
  return {
    id: record.id,
    name: record.name,
    memberIds: record.memberIds,
    hostId: hostOf(record, chiefId),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

/** Messages kept per room; older ones are dropped. */
const MESSAGES_KEPT = 2000;

/** Rooms, their messages, and each member's conversation for each room. */
export class RoomStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  list(): RoomRecord[] {
    const rows = this.#db
      .prepare('SELECT * FROM agents_rooms ORDER BY created_at, rowid')
      .all() as unknown as RoomRow[];
    return rows.map(toRecord);
  }

  get(id: string): RoomRecord | null {
    const row = this.#db.prepare('SELECT * FROM agents_rooms WHERE id = ?').get(id) as
      | RoomRow
      | undefined;
    return row === undefined ? null : toRecord(row);
  }

  insert(room: RoomRecord): void {
    this.#db
      .prepare(
        `INSERT INTO agents_rooms (id, name, members, host_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        room.id,
        room.name,
        JSON.stringify(room.memberIds),
        room.pickedHostId,
        room.createdAt,
        room.updatedAt,
      );
  }

  save(room: RoomRecord): void {
    this.#db
      .prepare(
        'UPDATE agents_rooms SET name = ?, members = ?, host_id = ?, updated_at = ? WHERE id = ?',
      )
      .run(room.name, JSON.stringify(room.memberIds), room.pickedHostId, room.updatedAt, room.id);
  }

  remove(id: string): void {
    transaction(this.#db, () => {
      this.#db.prepare('DELETE FROM agents_room_messages WHERE room_id = ?').run(id);
      this.#db.prepare('DELETE FROM agents_room_threads WHERE room_id = ?').run(id);
      this.#db.prepare('DELETE FROM agents_rooms WHERE id = ?').run(id);
    });
  }

  message(id: string): RoomMessageRecord | null {
    const row = this.#db.prepare('SELECT * FROM agents_room_messages WHERE id = ?').get(id) as
      | MessageRow
      | undefined;
    return row === undefined ? null : toMessage(row);
  }

  /** Oldest first: the `limit` messages before `before` (a seq), or the latest. */
  messages(
    roomId: string,
    limit: number,
    before: number | null,
  ): { messages: RoomMessageRecord[]; hasMore: boolean } {
    const rows = this.#db
      .prepare(
        `SELECT * FROM agents_room_messages WHERE room_id = ? AND seq < ?
         ORDER BY seq DESC LIMIT ?`,
      )
      .all(roomId, before ?? Number.MAX_SAFE_INTEGER, limit + 1) as unknown as MessageRow[];
    const hasMore = rows.length > limit;
    return { messages: rows.slice(0, limit).reverse().map(toMessage), hasMore };
  }

  /** Adds a message at the end of the room; its `seq` is given here. */
  add(message: Omit<RoomMessageRecord, 'seq'>): RoomMessageRecord {
    const last = this.#db
      .prepare('SELECT MAX(seq) AS seq FROM agents_room_messages WHERE room_id = ?')
      .get(message.roomId) as { seq: number | null };
    const saved: RoomMessageRecord = { ...message, seq: (last.seq ?? 0) + 1 };
    this.#db
      .prepare(
        `INSERT INTO agents_room_messages (id, room_id, seq, kind, agent_id, name, text, mentions,
           reply_to, thread_id, item_id, turn_id, code, resets_at, depth, at, attachments)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        saved.id,
        saved.roomId,
        saved.seq,
        saved.kind,
        saved.agentId,
        saved.name,
        saved.text,
        JSON.stringify(saved.mentions),
        saved.replyTo,
        saved.threadId,
        saved.itemId,
        saved.turnId,
        saved.code,
        saved.resetsAt,
        saved.depth,
        saved.at,
        saved.attachments === undefined || saved.attachments.length === 0
          ? null
          : JSON.stringify(saved.attachments),
      );
    this.#db
      .prepare('DELETE FROM agents_room_messages WHERE room_id = ? AND seq <= ?')
      .run(saved.roomId, saved.seq - MESSAGES_KEPT);
    return saved;
  }

  /**
   * How far a member's conversation holds the room: the message its last answer there was woken
   * by (what was said while it answered is still new to it). `null`: it never answered in this
   * conversation, or that message is gone.
   */
  heardUpTo(roomId: string, agentId: string, threadId: string, before: number): number | null {
    const row = this.#db
      .prepare(
        `SELECT woke.seq AS seq FROM agents_room_messages said
         JOIN agents_room_messages woke ON woke.id = said.reply_to
         WHERE said.room_id = ? AND said.agent_id = ? AND said.thread_id = ?
           AND said.kind = 'message' AND said.seq < ?
         ORDER BY said.seq DESC LIMIT 1`,
      )
      .get(roomId, agentId, threadId, before) as { seq: number } | undefined;
    return row?.seq ?? null;
  }

  /** Mentions an agent made in rooms since a time: they count toward its hourly cap. */
  mentionsSince(agentId: string, since: number): number {
    const row = this.#db
      .prepare(
        `SELECT COALESCE(SUM(json_array_length(mentions)), 0) AS n FROM agents_room_messages
         WHERE agent_id = ? AND kind = 'message' AND at >= ?`,
      )
      .get(agentId, since) as { n: number };
    return row.n;
  }

  threadOf(roomId: string, agentId: string): string | null {
    const row = this.#db
      .prepare('SELECT thread_id FROM agents_room_threads WHERE room_id = ? AND agent_id = ?')
      .get(roomId, agentId) as { thread_id: string } | undefined;
    return row?.thread_id ?? null;
  }

  setThread(roomId: string, agentId: string, threadId: string): void {
    this.#db
      .prepare(
        `INSERT INTO agents_room_threads (room_id, agent_id, thread_id) VALUES (?, ?, ?)
         ON CONFLICT (room_id, agent_id) DO UPDATE SET thread_id = excluded.thread_id`,
      )
      .run(roomId, agentId, threadId);
  }

  /** The room a conversation answers in, if it is a member's conversation for a room. */
  roomOfThread(threadId: string): { roomId: string; agentId: string } | null {
    const row = this.#db
      .prepare('SELECT room_id, agent_id FROM agents_room_threads WHERE thread_id = ?')
      .get(threadId) as { room_id: string; agent_id: string } | undefined;
    return row === undefined ? null : { roomId: row.room_id, agentId: row.agent_id };
  }
}
