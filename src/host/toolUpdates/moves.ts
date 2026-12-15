/**
 * A move between packages (OpenCode 1's `opencode-ai` to OpenCode 2's `@opencode/cli`, `plans.ts`)
 * noted in the app's database while its steps run: one row, written before the old package goes
 * and cleared when the steps end. A start that finds a row with neither package in the prefix
 * (the app quit between the two steps) runs the install by itself.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Database } from '../kernel/database';
import type { MoveNote } from './checker';
import { type Launch, moveLaunch, type NpmMove } from './plans';

export interface Noted {
  readonly providerId: string;
  readonly move: NpmMove;
  /** The version the move installs. */
  readonly version: string;
}

interface Row {
  provider_id: string;
  prefix: string;
  from_package: string;
  to_package: string;
  version: string;
  npm: string | null;
}

export function moveNotes(
  db: Database,
  now: () => number = Date.now,
): MoveNote & { all(): Noted[] } {
  const put = db.prepare(
    `INSERT INTO tool_updates_moving (provider_id, prefix, from_package, to_package, version, npm, at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(provider_id) DO UPDATE SET prefix = excluded.prefix,
       from_package = excluded.from_package, to_package = excluded.to_package,
       version = excluded.version, npm = excluded.npm, at = excluded.at`,
  );
  const remove = db.prepare('DELETE FROM tool_updates_moving WHERE provider_id = ?');
  const all = db.prepare('SELECT * FROM tool_updates_moving ORDER BY at');
  return {
    begin: (providerId, move, version) => {
      put.run(providerId, move.prefix, move.from, move.to, version, move.npm ?? null, now());
    },
    end: (providerId) => {
      remove.run(providerId);
    },
    all: () =>
      (all.all() as unknown as Row[]).map((row) => ({
        providerId: row.provider_id,
        version: row.version,
        move: {
          prefix: row.prefix,
          from: row.from_package,
          to: row.to_package,
          ...(row.npm === null ? {} : { npm: row.npm }),
        },
      })),
  };
}

/** A package installed in an npm prefix: its record under `node_modules`. */
export function hasPackage(
  prefix: string,
  name: string,
  exists: (path: string) => boolean = existsSync,
): boolean {
  return exists(join(prefix, 'node_modules', ...name.split('/'), 'package.json'));
}

/**
 * What a start does about a noted move: the new package's install when neither package is in the
 * prefix; null when either is (the move ended, or the old package never left).
 */
export function leftover(
  note: Noted,
  exists: (path: string) => boolean = existsSync,
): Launch | null {
  const { prefix, from, to } = note.move;
  if (hasPackage(prefix, from, exists) || hasPackage(prefix, to, exists)) return null;
  const install = moveLaunch(note.move, note.version, note.version).steps?.install;
  return install === undefined ? null : { file: install.file, args: install.args };
}
