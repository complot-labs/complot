import type { Item, ItemOp } from '../../../../shared/sessions';
import { host } from '../../../lib/host';
import { getSetting, hostSettings } from '../../../lib/settings';
import { activeThread, panel } from '../../code/workbench';
import { frontTab } from '../actions';
import { keysOf } from '../keys';
import { documents } from './documents';

/**
 * "Follow the agent": while the setting is on, the file the agent of the
 * thread on screen edits is shown in the viewer's preview tab, at the place
 * of the edit. Off, nothing of a thread's stream is listened to.
 */

/** An edit that ended longer ago than this is history coming back, not the agent at work. */
const RECENT_MS = 10_000;
/** Edits already followed, so one edit moves the viewer once. */
const REMEMBERED = 400;

export interface EditedPlace {
  /** As the tool named it: absolute, or relative to the thread's folder. */
  readonly path: string;
  /** The first line the edit changes (1-based), when its patch says. */
  readonly line: number | null;
}

/** The first changed line of a unified diff, in the file as it is after the change. */
export function firstChangedLine(patch: string | null): number | null {
  if (patch === null) return null;
  const header = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@.*$/m.exec(patch);
  if (header === null) return null;
  let line = Number(header[1]);
  // A hunk opens with lines that did not change: the edit starts after them.
  for (const row of patch.slice(header.index + header[0].length + 1).split('\n')) {
    if (!row.startsWith(' ')) break;
    line++;
  }
  return Math.max(1, line);
}

/**
 * Where an item says the agent is editing now, or null. An edit is followed
 * when there is something to show: it is done, or its patch is known (an edit
 * waiting to be allowed). One that failed or was refused changed nothing.
 */
export function editedPlace(item: Item, now: number): EditedPlace | null {
  if (item.kind !== 'tool') return null;
  const { tool } = item;
  if (tool.category !== 'edit' || tool.detail?.type !== 'edit') return null;
  const path = tool.detail.path.trim();
  if (path === '') return null;
  const line = firstChangedLine(tool.detail.patch);
  if (tool.status === 'running') return line === null ? null : { path, line };
  if (tool.status !== 'done') return null;
  if (tool.endedAt === null || now - tool.endedAt > RECENT_MS) return null;
  return { path, line };
}

/** The places to show for a batch of changes, each edit once. `seen` is updated. */
export function followTargets(
  ops: readonly ItemOp[],
  seen: Set<string>,
  now: number,
): EditedPlace[] {
  const places: EditedPlace[] = [];
  for (const op of ops) {
    if (op.op === 'append') continue;
    const place = editedPlace(op.item, now);
    if (place === null || seen.has(op.item.id)) continue;
    seen.add(op.item.id);
    if (seen.size > REMEMBERED) {
      for (const oldest of seen) {
        seen.delete(oldest);
        break;
      }
    }
    places.push(place);
  }
  return places;
}

/** Starts following for as long as the setting is on. Returns the undo. */
export function followAgent(): () => void {
  const seen = new Set<string>();
  let offItems: (() => void) | null = null;
  let stopped = false;

  const apply = (on: boolean): void => {
    if (stopped) return;
    if (on && offItems === null) {
      offItems = host.on('sessions.itemsChanged', ({ threadId, ops }) => {
        const context = activeThread.get();
        if (context === null || context.threadId !== threadId) return;
        if (getSetting('workspace.section') !== 'code' || !getSetting(keysOf(context).open)) {
          return;
        }
        for (const { path, line } of followTargets(ops, seen, Date.now())) {
          // Never take the place of a file the person is in the middle of editing.
          const front = frontTab(context);
          const frontPath = front?.kind === 'file' ? front.state.path : undefined;
          if (typeof frontPath === 'string' && documents.isDirty(frontPath)) continue;
          panel.open({
            kind: 'file',
            path,
            ...(line === null ? {} : { line }),
            preview: true,
            // The viewer shows it; the focus stays where the person is typing.
            follow: true,
          });
        }
      });
    } else if (!on && offItems !== null) {
      offItems();
      offItems = null;
      seen.clear();
    }
  };

  const offSettings = host.on('settings.changed', (change) => {
    if (change.key === 'dock.followAgent') apply(change.value);
  });
  apply(getSetting('dock.followAgent'));
  // The window's copy of the settings may not be here yet when this starts: the host's own
  // first answer, read once for the whole window, says it.
  void hostSettings().then((snapshot) => {
    if (!stopped) apply(snapshot['dock.followAgent']);
  });

  return () => {
    stopped = true;
    offSettings();
    offItems?.();
    offItems = null;
  };
}
