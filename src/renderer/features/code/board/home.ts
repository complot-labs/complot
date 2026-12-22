/**
 * A thread's work going home on this computer: merged into its base without a pull request, and
 * taken back. The board's lines and the git action of the thread's header both use it.
 */

import { appMessageStrings } from '../../../../shared/app-message/message';
import { installOf, type MissingInstall } from '../../../../shared/dependencies';
import type { ShipResult } from '../../../../shared/git';
import { RpcError } from '../../../../shared/rpc/errors';
import type { MergeBlock } from '../../../../shared/work';
import { host } from '../../../lib/host';
import { currentStrings } from '../../../lib/i18n';
import { confirm } from '../../../ui/ConfirmDialog';
import { toast } from '../../../ui/Toast';
import type { ToastAction } from '../../../ui/toast-store';
import { installAndGoOn } from '../../ship/install';
import { clearOutcome, type GoOn, noteRefused } from '../../ship/store';
import { shipStrings } from '../../ship/strings';
import { openThread } from '../actions';
import { codeData } from '../state';
import { activeThread } from '../workbench';
import { openWith } from './open-with';
import { boardStrings } from './strings';

const words = () => currentStrings(boardStrings);

const MERGE_MS = 5 * 60_000;

export function titleOfThread(threadId: string): string | undefined {
  const title = codeData.get().threads.get(threadId)?.title.trim();
  return title === '' ? undefined : title;
}

/** A failure, said with the name of the thread it is about. */
export function failed(text: string, threadId?: string, action?: ToastAction): void {
  const about = threadId === undefined ? undefined : titleOfThread(threadId);
  toast({
    text,
    tone: 'error',
    ...(about === undefined ? {} : { about }),
    ...(action === undefined ? {} : { action }),
  });
}

export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Sends the thread's agent a message of the person's, queued behind a turn that runs. */
export async function send(threadId: string, text: string): Promise<void> {
  await host.call('sessions.send', { threadId, text, attachments: [], whenBusy: 'queue' });
  const about = titleOfThread(threadId);
  toast({
    text: words().sent,
    tone: 'ok',
    id: 'board.sent',
    ...(about === undefined ? {} : { about }),
  });
}

function someFiles(files: readonly string[]): string {
  const name = (files[0] ?? '').split('/').at(-1) ?? '';
  return files.length > 1 ? words().andMore(name, files.length - 1) : name;
}

function blockText(block: MergeBlock, base: string): string {
  const s = words();
  switch (block.kind) {
    case 'running':
      return s.blockRunning;
    case 'noBase':
      return s.blockNoBase;
    case 'nothing':
      return s.blockNothing(base);
    case 'unfinished':
      return block.where === 'thread' ? s.blockThreadUnfinished : s.blockFolderUnfinished;
    case 'folderBusy':
      return s.blockFolderBusy;
    case 'changes':
      return s.blockChanges(someFiles(block.files));
    case 'staged':
      return s.blockStaged(someFiles(block.files));
    case 'inTheWay':
      return s.blockInTheWay(someFiles(block.files));
    case 'conflicts':
      return s.conflictsTitle(base);
    case 'oldGit':
      return s.blockOldGit;
    case 'moved':
      return s.blockMoved;
    case 'pushed':
      return s.blockPushed;
  }
}

/** Why nothing was merged, when that is why it failed. */
export function blockOf(
  error: unknown,
): { readonly block: MergeBlock; readonly base: string } | null {
  if (!(error instanceof RpcError) || error.code !== 'work.blocked') return null;
  const data = error.data as { block?: MergeBlock; base?: string | null } | undefined;
  return data?.block === undefined ? null : { block: data.block, base: data.base ?? '' };
}

/** The hook that refused the commit a merge makes first, when that is why it failed. */
function refusalOf(error: unknown): NonNullable<ShipResult['error']> | null {
  if (!(error instanceof RpcError) || error.code !== 'work.commit_failed') return null;
  const { code, data } = (error.data ?? {}) as { code?: string; data?: unknown };
  return code === 'git.hook_failed' ? { code, message: error.message, data: data ?? null } : null;
}

/**
 * Said from a list: a hook refused, and the thread's copy has none of the project's packages. One
 * press opens the thread, installs them there in its terminal and goes on with `again`.
 */
export function lacksPackages(
  threadId: string,
  folder: string,
  install: MissingInstall,
  again: GoOn,
): void {
  const s = currentStrings(shipStrings);
  failed(s.failInstallThere, threadId, {
    label: s.installAndGoOn,
    run: () => {
      openThread(threadId);
      const show = (sessionId: string): void => openWith(threadId, { kind: 'terminal', sessionId });
      void installAndGoOn({ threadId, folder, install, show, again });
    },
  });
}

/** What went wrong with a base, in the interface's words. */
export function explainBase(error: unknown): string {
  const blocked = blockOf(error);
  return blocked === null
    ? words().couldNot(messageOf(error))
    : blockText(blocked.block, blocked.base);
}

export async function undoMerge(id: string, base: string): Promise<void> {
  try {
    await host.call('work.undoMerge', { id }, { timeoutMs: MERGE_MS });
    toast({ text: words().mergeUndone(base) });
  } catch (error) {
    failed(explainBase(error));
  }
}

/**
 * Merges a thread's branch into its base on this computer (what is not committed is committed on
 * its branch first). It can be taken back from the line that says it. A conflict goes to the
 * agent, who works it out in the thread's own worktree. `only`: the files to commit first, when
 * not all of them are the thread's work.
 */
export async function mergeHome(
  threadId: string,
  only: readonly string[] | null = null,
): Promise<void> {
  const s = words();
  const folder = codeData.get().workspaces.get(threadId)?.folder ?? null;
  try {
    const params = { threadId, paths: only };
    const merge = await host.call('work.merge', params, { timeoutMs: MERGE_MS });
    // Its work is home: what kept it from there is no news.
    if (folder !== null) clearOutcome(folder);
    const about = titleOfThread(threadId);
    toast({
      text: s.merged(merge.base),
      tone: 'ok',
      ...(about === undefined ? {} : { about }),
      action: { label: s.undo, run: () => void undoMerge(merge.id, merge.base) },
    });
  } catch (error) {
    const refusal = refusalOf(error);
    if (refusal !== null && folder !== null) {
      const again: GoOn = (paths) => mergeHome(threadId, paths);
      await noteRefused(folder, refusal, again);
      // With the thread on screen its header says it, with what the hook printed.
      if (activeThread.get()?.threadId === threadId) return;
      const install = installOf(refusal.data);
      if (install !== null) lacksPackages(threadId, folder, install, again);
      else failed(explainBase(error), threadId);
      return;
    }
    const blocked = blockOf(error);
    if (blocked?.block.kind !== 'conflicts') {
      failed(explainBase(error), threadId);
      return;
    }
    const { base } = blocked;
    const { files } = blocked.block;
    const resolve = await confirm({
      title: s.conflictsTitle(base),
      body: s.conflictsBody(someFiles(files)),
      confirmLabel: s.resolveWithAgent,
    });
    if (!resolve) return;
    await send(threadId, currentStrings(appMessageStrings).mergeBase(base, files.join(', '))).catch(
      (reason: unknown) => failed(s.couldNot(messageOf(reason)), threadId),
    );
  }
}
