/**
 * A thread's work going home on this computer: merged into its base without a pull request, and
 * taken back. The board's lines and the git action of the thread's header both use it.
 */

import { appMessageStrings } from '../../../../shared/app-message/message';
import { RpcError } from '../../../../shared/rpc/errors';
import type { MergeBlock } from '../../../../shared/work';
import { host } from '../../../lib/host';
import { currentStrings } from '../../../lib/i18n';
import { confirm } from '../../../ui/ConfirmDialog';
import { toast } from '../../../ui/Toast';
import { codeData } from '../state';
import { boardStrings } from './strings';

const words = () => currentStrings(boardStrings);

const MERGE_MS = 5 * 60_000;

export function titleOfThread(threadId: string): string | undefined {
  const title = codeData.get().threads.get(threadId)?.title.trim();
  return title === '' ? undefined : title;
}

/** A failure, said with the name of the thread it is about. */
export function failed(text: string, threadId?: string): void {
  const about = threadId === undefined ? undefined : titleOfThread(threadId);
  toast({ text, tone: 'error', ...(about === undefined ? {} : { about }) });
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
 * agent, who works it out in the thread's own worktree.
 */
export async function mergeHome(threadId: string): Promise<void> {
  const s = words();
  try {
    const merge = await host.call('work.merge', { threadId }, { timeoutMs: MERGE_MS });
    const about = titleOfThread(threadId);
    toast({
      text: s.merged(merge.base),
      tone: 'ok',
      ...(about === undefined ? {} : { about }),
      action: { label: s.undo, run: () => void undoMerge(merge.id, merge.base) },
    });
  } catch (error) {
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
