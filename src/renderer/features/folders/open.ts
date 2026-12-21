import { RpcError } from '../../../shared/rpc/errors';
import { host } from '../../lib/host';
import { currentStrings } from '../../lib/i18n';
import { getSetting } from '../../lib/settings';
import { toast } from '../../ui/Toast';
import { activeThread, panel } from '../code/workbench';
import { baseKey } from './check';
import { isUnder, lastName } from './scope';
import { folderChecks } from './store';
import { folderStrings } from './strings';

export interface FolderPress {
  /** The folder's absolute path, as the host gave it. */
  readonly folder: string;
  /** The folder the answer was written in. */
  readonly base: string;
  /** What was asked of the host for this chip (its place in what is kept). */
  readonly asked: string;
  /** The name as the answer wrote it. */
  readonly written: string;
}

/**
 * Whether the side panel's Files can show the folder: it shows the folder of
 * the Code thread on screen, so the answer must be that thread's and the
 * folder inside it.
 */
function inFiles(base: string, folder: string): boolean {
  const thread = activeThread.get();
  if (thread === null || thread.cwd === null) return false;
  if (getSetting('workspace.section') !== 'code') return false;
  return baseKey(thread.cwd) === baseKey(base) && isUnder(thread.cwd, folder);
}

const reason = (error: unknown): string =>
  error instanceof Error && error.message !== '' ? error.message : String(error);

/**
 * A press on a folder's chip. Inside the thread's folder, the side panel
 * opens on Files with the tree opened down to it; anywhere else (another
 * project, an agent's workspace, the rest of the disk) the system's file
 * manager shows it. A folder that has gone since is said in one line, and its
 * chip goes back to being text.
 */
export function openFolder({ folder, base, asked, written }: FolderPress): void {
  const s = currentStrings(folderStrings);
  const gone = (): void => {
    folderChecks.set(base, asked, false);
    toast(s.notFound(written));
  };
  if (inFiles(base, folder) && panel.open({ kind: 'files', path: folder, open: true })) {
    // The panel answers the press at once; whether the folder is still there is asked behind it.
    host
      .call('files.folders', { base, paths: [folder] })
      .then((answers) => {
        if (answers[0] == null) gone();
      })
      .catch(() => undefined);
    return;
  }
  host.call('files.openFolder', { path: folder }).catch((error: unknown) => {
    if (error instanceof RpcError && error.code === 'files.not_found') gone();
    else toast({ tone: 'error', text: s.openFailed(lastName(folder), reason(error)) });
  });
}
