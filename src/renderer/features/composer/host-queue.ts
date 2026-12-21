import { mediaUrl } from '../../../shared/media';
import { RpcError } from '../../../shared/rpc/errors';
import type { Attachment, QueuedMessage } from '../../../shared/sessions';
import { host } from '../../lib/host';
import { thumbPixels } from '../thread/media/source';
import { messageDraft } from './editing';
import type { ComposerDraft } from './types';

/**
 * A message of a thread taken up again in its box, the same in Code and in Agents. The composer
 * itself never talks to the host: a screen imports this file (not the feature's index, which
 * stays free of the host for its tests).
 */

/** The message as the box shows it, its pictures read through the thread. */
export function editableMessage(
  threadId: string,
  message: Pick<QueuedMessage, 'text' | 'attachments'>,
): ComposerDraft {
  return messageDraft(message, (path) => mediaUrl(threadId, path, thumbPixels('tile')));
}

/** Runs a rewrite of a waiting message; `false` when it no longer waits: it went out, or was taken out. */
export async function stillWaits(rewrite: Promise<unknown>): Promise<boolean> {
  try {
    await rewrite;
    return true;
  } catch (error) {
    const gone =
      error instanceof RpcError &&
      (error.code === 'sessions.not_found' || error.code === 'code.not_found');
    if (gone) return false;
    throw error;
  }
}

/** Rewrites a queued message in its place. */
export function rewriteQueued(
  threadId: string,
  queuedId: string,
  message: { readonly text: string; readonly attachments: readonly Attachment[] },
): Promise<boolean> {
  return stillWaits(
    host.call('sessions.editQueued', {
      threadId,
      queuedId,
      text: message.text,
      attachments: message.attachments,
    }),
  );
}
