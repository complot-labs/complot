/**
 * The rows of tool updates at the foot of the left column, worked out from the host's state and
 * what this start of the app remembers: rows put away with their close glyph (until the next
 * start) and rows that said "Up to date" and left. One row per tool with an update the app can
 * run, or with an update that was asked for; the same store as the Accounts card, so the two
 * never disagree.
 */
import type {
  ToolUpdate,
  ToolUpdatesState,
  UpdateFailure,
  UpdateHold,
} from '../../../shared/toolUpdates';

export type RowState =
  /** An update is there: the row offers it. */
  | { readonly kind: 'offer' }
  /** Asked for while the tool works: it starts when they finish. */
  | { readonly kind: 'waiting'; readonly hold: UpdateHold | null }
  /** Another tool updates first: its name. */
  | { readonly kind: 'queued'; readonly after: string }
  /** Running: no amount yet (`null`), or the percent the tool reports. */
  | { readonly kind: 'running'; readonly progress: number | null }
  /** It went well: the version the tool reports now. */
  | { readonly kind: 'done'; readonly version: string }
  /** It went wrong: why, when known. */
  | { readonly kind: 'failed'; readonly failure: UpdateFailure | null }
  /**
   * A newer major: told, with Show. Its card holds the maker's command, or, once Complot was
   * checked with that major (`checked`), its Update and the confirmation it needs.
   */
  | { readonly kind: 'major'; readonly version: string; readonly checked: boolean };

export interface UpdateRow {
  readonly providerId: string;
  readonly name: string;
  readonly installed: string;
  readonly latest: string | null;
  readonly state: RowState;
}

/** What a close glyph puts away: this tool's update to this version. */
export function closeKey(tool: Pick<ToolUpdate, 'providerId' | 'latest'>): string {
  return `${tool.providerId}@${tool.latest ?? ''}`;
}

/** What leaves once it said "Up to date": this tool, updated to this version. */
export function doneKey(tool: Pick<ToolUpdate, 'providerId' | 'updatedTo'>): string {
  return `${tool.providerId}>${tool.updatedTo ?? ''}`;
}

function stateOf(tool: ToolUpdate, nameOf: (providerId: string | null) => string): RowState | null {
  switch (tool.phase) {
    case null:
      if (tool.available && tool.updatable && tool.latest !== null) return { kind: 'offer' };
      return tool.major === null
        ? null
        : { kind: 'major', version: tool.major.version, checked: tool.major.checked };
    case 'waiting':
      return { kind: 'waiting', hold: tool.hold };
    case 'queued':
      return { kind: 'queued', after: nameOf(tool.after) };
    case 'running':
      return { kind: 'running', progress: tool.progress };
    case 'done':
      return { kind: 'done', version: tool.updatedTo ?? tool.installed };
    case 'failed':
      return { kind: 'failed', failure: tool.failure };
  }
}

/**
 * The rows, in the tools' order. A tool installed in a way the app does not update has no row:
 * there is nothing to press (Accounts says why). With the switch off only an update already
 * asked for keeps its row.
 */
export function rowsOf(
  state: ToolUpdatesState,
  closed: ReadonlySet<string>,
  gone: ReadonlySet<string>,
): UpdateRow[] {
  const rows: UpdateRow[] = [];
  const nameOf = (providerId: string | null): string =>
    state.tools.find((tool) => tool.providerId === providerId)?.name ?? '';
  for (const tool of state.tools) {
    if (!state.enabled && tool.phase === null) continue;
    if (tool.phase === 'done' && gone.has(doneKey(tool))) continue;
    const row = stateOf(tool, nameOf);
    if (row === null) continue;
    // A major's row is put away by its own version: a later update in the line is told again.
    const latest = row.kind === 'major' ? row.version : tool.latest;
    if (closed.has(closeKey({ providerId: tool.providerId, latest }))) continue;
    rows.push({
      providerId: tool.providerId,
      name: tool.name,
      installed: tool.installed,
      latest,
      state: row,
    });
  }
  return rows;
}

/**
 * A new update of this tool was asked for: the rows of its earlier updates that left are
 * forgotten, so this one says "Up to date" too, even to the same version.
 */
export function askedAgain(gone: ReadonlySet<string>, providerId: string): Set<string> {
  return new Set([...gone].filter((key) => !key.startsWith(`${providerId}>`)));
}

/** The rows that offer an update: what "Update all" runs and what the notice counts. */
export function offered(rows: readonly UpdateRow[]): UpdateRow[] {
  return rows.filter((row) => row.state.kind === 'offer');
}

/** What the notice is about: the offered updates, as one key. */
export function offerKey(rows: readonly UpdateRow[]): string {
  return offered(rows)
    .map((row) => `${row.providerId}@${row.latest ?? ''}`)
    .join(',');
}
