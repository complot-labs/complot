import type { PocketPhoneKind } from '../../shared/pocket';
import type { Database } from '../kernel/database';
import type { Migration } from '../kernel/migrations';

/** Append-only. */
export const pocketMigrations: readonly Migration[] = [
  {
    name: 'create-pocket',
    up: `
      CREATE TABLE pocket_kept (
        name TEXT PRIMARY KEY,
        value TEXT NOT NULL
      ) STRICT;
      CREATE TABLE pocket_phones (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        paired_at INTEGER NOT NULL,
        seen_at INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE pocket_keys (
        hash TEXT PRIMARY KEY,
        phone_id TEXT NOT NULL,
        made_at INTEGER NOT NULL,
        used_at INTEGER
      ) STRICT;
      CREATE INDEX pocket_keys_phone ON pocket_keys (phone_id);
      CREATE TABLE pocket_homes (
        hash TEXT PRIMARY KEY,
        phone_id TEXT NOT NULL,
        made_at INTEGER NOT NULL,
        made_for TEXT NOT NULL,
        key_hash TEXT
      ) STRICT;
      CREATE TABLE pocket_pushes (
        key_hash TEXT PRIMARY KEY,
        phone_id TEXT NOT NULL,
        sealed TEXT NOT NULL,
        at INTEGER NOT NULL
      ) STRICT;
    `,
  },
];

export interface KeptPhone {
  readonly id: string;
  readonly name: string;
  readonly kind: PocketPhoneKind;
  readonly pairedAt: number;
  readonly seenAt: number;
}

export interface KeptKey {
  readonly hash: string;
  readonly phoneId: string;
  readonly madeAt: number;
  /** Null: given out, and never seen since. */
  readonly usedAt: number | null;
}

export interface KeptHome {
  readonly phoneId: string;
  readonly madeAt: number;
  /** Where on the private network the phone was as it read it. */
  readonly madeFor: string;
  /** The key it was changed for, once it was. */
  readonly keyHash: string | null;
}

export interface KeptPush {
  readonly keyHash: string;
  readonly phoneId: string;
  /** The subscription, sealed by the system's store. */
  readonly sealed: string;
}

type KeptName = 'on' | 'port' | 'told' | 'served' | 'address' | 'signer';
type Row = Record<string, unknown>;

const kindOf = (value: unknown): PocketPhoneKind =>
  value === 'iphone' || value === 'android' ? value : 'other';

export class PocketStore {
  readonly #db: Database;

  constructor(db: Database) {
    this.#db = db;
  }

  kept(name: KeptName): string | null {
    const row = this.#db.prepare('SELECT value FROM pocket_kept WHERE name = ?').get(name);
    return row === undefined ? null : String((row as Row).value);
  }

  keep(name: KeptName, value: string | null): void {
    if (value === null) this.#db.prepare('DELETE FROM pocket_kept WHERE name = ?').run(name);
    else {
      this.#db
        .prepare('INSERT OR REPLACE INTO pocket_kept (name, value) VALUES (?, ?)')
        .run(name, value);
    }
  }

  // ------------------------------------------------------------------ phones

  phones(): KeptPhone[] {
    return (this.#db.prepare('SELECT * FROM pocket_phones ORDER BY paired_at').all() as Row[]).map(
      (row) => ({
        id: String(row.id),
        name: String(row.name),
        kind: kindOf(row.kind),
        pairedAt: Number(row.paired_at),
        seenAt: Number(row.seen_at),
      }),
    );
  }

  phone(id: string): KeptPhone | null {
    return this.phones().find((phone) => phone.id === id) ?? null;
  }

  addPhone(phone: KeptPhone): void {
    this.#db
      .prepare(
        'INSERT INTO pocket_phones (id, name, kind, paired_at, seen_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(phone.id, phone.name, phone.kind, phone.pairedAt, phone.seenAt);
  }

  seen(phoneId: string, at: number): void {
    this.#db.prepare('UPDATE pocket_phones SET seen_at = ? WHERE id = ?').run(at, phoneId);
  }

  /** The phone and everything that was given to it. */
  removePhone(id: string): void {
    this.#db.prepare('DELETE FROM pocket_pushes WHERE phone_id = ?').run(id);
    this.#db.prepare('DELETE FROM pocket_homes WHERE phone_id = ?').run(id);
    this.#db.prepare('DELETE FROM pocket_keys WHERE phone_id = ?').run(id);
    this.#db.prepare('DELETE FROM pocket_phones WHERE id = ?').run(id);
  }

  // -------------------------------------------------------------------- keys

  key(hash: string): KeptKey | null {
    const row = this.#db.prepare('SELECT * FROM pocket_keys WHERE hash = ?').get(hash) as
      | Row
      | undefined;
    if (row === undefined) return null;
    return {
      hash,
      phoneId: String(row.phone_id),
      madeAt: Number(row.made_at),
      usedAt: row.used_at === null ? null : Number(row.used_at),
    };
  }

  addKey(hash: string, phoneId: string, at: number): void {
    this.#db
      .prepare('INSERT INTO pocket_keys (hash, phone_id, made_at, used_at) VALUES (?, ?, ?, NULL)')
      .run(hash, phoneId, at);
  }

  keyUsed(hash: string, at: number): void {
    this.#db.prepare('UPDATE pocket_keys SET used_at = ? WHERE hash = ?').run(at, hash);
  }

  removeKey(hash: string): void {
    this.#db.prepare('DELETE FROM pocket_pushes WHERE key_hash = ?').run(hash);
    this.#db.prepare('DELETE FROM pocket_keys WHERE hash = ?').run(hash);
  }

  /** Keys not used since `before`, and the phones left with none. Returns the ids of those. */
  forgetIdle(before: number): string[] {
    const old = this.#db
      .prepare('SELECT hash FROM pocket_keys WHERE COALESCE(used_at, made_at) < ?')
      .all(before) as Row[];
    for (const { hash } of old) this.removeKey(String(hash));
    const gone = this.#db
      .prepare('SELECT id FROM pocket_phones WHERE id NOT IN (SELECT phone_id FROM pocket_keys)')
      .all() as Row[];
    for (const { id } of gone) this.removePhone(String(id));
    return gone.map(({ id }) => String(id));
  }

  // ----------------------------------------------- the codes of the icons

  home(hash: string): KeptHome | null {
    const row = this.#db.prepare('SELECT * FROM pocket_homes WHERE hash = ?').get(hash) as
      | Row
      | undefined;
    if (row === undefined) return null;
    return {
      phoneId: String(row.phone_id),
      madeAt: Number(row.made_at),
      madeFor: String(row.made_for),
      keyHash: row.key_hash === null ? null : String(row.key_hash),
    };
  }

  /** A new code; a phone keeps its latest few, since any page load may be the one it was added on. */
  addHome(home: Omit<KeptHome, 'keyHash'> & { readonly hash: string }, latest: number): void {
    const { hash, phoneId, madeAt, madeFor } = home;
    this.#db
      .prepare(
        'INSERT INTO pocket_homes (hash, phone_id, made_at, made_for, key_hash) VALUES (?, ?, ?, ?, NULL)',
      )
      .run(hash, phoneId, madeAt, madeFor);
    this.#db
      .prepare(
        `DELETE FROM pocket_homes WHERE phone_id = ? AND hash NOT IN (
           SELECT hash FROM pocket_homes WHERE phone_id = ? ORDER BY made_at DESC, rowid DESC LIMIT ?
         )`,
      )
      .run(phoneId, phoneId, latest);
  }

  homeUsed(hash: string, keyHash: string): void {
    this.#db.prepare('UPDATE pocket_homes SET key_hash = ? WHERE hash = ?').run(keyHash, hash);
  }

  // ------------------------------------------------------------ notifications

  pushes(): KeptPush[] {
    return (this.#db.prepare('SELECT * FROM pocket_pushes').all() as Row[]).map((row) => ({
      keyHash: String(row.key_hash),
      phoneId: String(row.phone_id),
      sealed: String(row.sealed),
    }));
  }

  addPush(push: KeptPush, at: number): void {
    this.#db
      .prepare(
        'INSERT OR REPLACE INTO pocket_pushes (key_hash, phone_id, sealed, at) VALUES (?, ?, ?, ?)',
      )
      .run(push.keyHash, push.phoneId, push.sealed, at);
  }

  removePush(keyHash: string): void {
    this.#db.prepare('DELETE FROM pocket_pushes WHERE key_hash = ?').run(keyHash);
  }
}
