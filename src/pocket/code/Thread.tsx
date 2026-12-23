import { type ReactNode, useEffect, useMemo } from 'react';
import { controlsMark, useControls } from '../../renderer/features/code/controls';
import { folderOf } from '../../renderer/features/code/derive';
import { withMeasuredChanges } from '../../renderer/features/code/item-ops';
import { firstMessage, itemsShown, waitingMessages } from '../../renderer/features/code/prep';
import { useCodeData } from '../../renderer/features/code/state';
import { codeStrings } from '../../renderer/features/code/strings';
import { useTurnTotals } from '../../renderer/features/code/turns';
import { Shimmer } from '../../renderer/features/motif/indicator/Shimmer';
import { WorkingIndicator } from '../../renderer/features/motif/indicator/WorkingIndicator';
import { MINUS } from '../../renderer/features/thread/format';
import { readThreadAgain, useThreadItems } from '../../renderer/features/thread/items';
import { useStrings } from '../../renderer/lib/i18n';
import { useWindowVisibility } from '../../renderer/lib/visibility';
import { Icon } from '../../renderer/ui/Icon';
import { isBeingMade } from '../../shared/code';
import { ownWords } from '../../shared/own-words';
import type { QueuedMessage, Thread } from '../../shared/sessions';
import { host } from '../host';
import { open } from '../nav';
import { projectName, threadName } from '../now/Now';
import { Box } from '../parts/Box';
import { Head, Wide } from '../parts/bits';
import { answerRequest, Room, settleRequest, stopTurn } from '../parts/Room';
import { sayWhy } from '../parts/toast';
import { useOpen } from '../road/watch';
import { pocketStrings } from '../strings';
import { ControlChips } from './ControlChips';
import { changeControl, markSeen, sendToThread } from './send';

/** A thread: its conversation, what it asks, its changes, and the box one answers in. */
export function ThreadScreen({ id }: { readonly id: string }) {
  const data = useCodeData();
  const thread = data.threads.get(id);
  return thread === undefined ? null : <Open thread={thread} />;
}

function Open({ thread }: { readonly thread: Thread }) {
  const s = useStrings(pocketStrings);
  const c = useStrings(codeStrings);
  const data = useCodeData();
  const { id } = thread;
  const workspace = data.workspaces.get(id);
  const provider = data.providers.find((one) => one.id === thread.providerId);
  const project = projectName(data, thread);
  const folder = folderOf(thread, workspace);
  useOpen('thread', id, 0);

  const visible = useWindowVisibility() === 'visible';
  useEffect(() => {
    if (visible && thread.unread) markSeen(id);
  }, [visible, thread.unread, id]);

  const state = useThreadItems(id);
  const totals = useTurnTotals(workspace?.repository === true ? id : null);
  const items = useMemo(
    () =>
      withMeasuredChanges(itemsShown(state.items, firstMessage(thread, workspace, null)), totals),
    [state.items, thread, workspace, totals],
  );
  const running = thread.state === 'running' || thread.state === 'waiting' || state.sending;
  const making = workspace !== undefined && isBeingMade(workspace);
  const queued = making ? waitingMessages(workspace, state.items) : thread.queued;

  const controls = useControls(
    provider?.state === 'ready' ? thread.providerId : null,
    thread.controls,
    controlsMark(provider, thread),
  );
  // Changes of its own folder; in the project's own the count is everybody's, so only the way there.
  const changes = workspace?.changes ?? null;
  const files = changes?.brought === true ? 0 : (changes?.files ?? 0);
  const rests = !running && !making;

  return (
    <>
      <Head
        title={threadName(data, thread, c.newThread)}
        under={[project, provider?.name].filter((one) => one != null).join(' · ')}
      >
        {/* With nothing left to commit too: its branch is still to be pushed, asked for or merged. */}
        {workspace?.repository === true && folder !== null && (
          <button
            type="button"
            className="pk-counts"
            aria-label={s.changes}
            onClick={() => open({ at: 'changes', id })}
          >
            {files > 0 && changes !== null ? (
              <>
                <b data-add="">+{changes.added}</b>
                <b data-del="">
                  {MINUS}
                  {changes.removed}
                </b>
              </>
            ) : (
              <Icon name="file-diff" size={20} />
            )}
          </button>
        )}
      </Head>
      {state.error !== null ? (
        <div className="pk-failed">
          <p>{state.error}</p>
          <Wide main onPress={() => readThreadAgain(id)}>
            {s.tryAgain}
          </Wide>
        </div>
      ) : (
        <Room
          threadId={id}
          items={items}
          running={running}
          cwd={thread.cwd}
          hasOlder={state.hasOlder}
          loadingOlder={state.loadingOlder}
          sends={state.sends}
          onAnswer={(requestId, answer) => answerRequest(id, requestId, answer)}
          onSettle={(requestId, act, answer) => settleRequest(id, requestId, act, answer)}
          onStop={() => stopTurn(id)}
        >
          {making && (
            <Working onStop={() => stopMaking(id)}>
              <Shimmer>{s.makingCopy}</Shimmer>
            </Working>
          )}
          {workspace?.state === 'failed' && (
            <p className="pk-ended" data-tone="bad">
              <Icon name="circle-alert" size={16} />
              <span>{s.copyFailed}</span>
            </p>
          )}
          {rests && files > 0 && data.pullRequests.get(id) !== 'merged' && (
            <button type="button" className="pk-next" onClick={() => open({ at: 'changes', id })}>
              <Icon name="file-diff" size={16} />
              {s.seeChanges(files)}
              <Icon name="chevron-right" size={14} />
            </button>
          )}
        </Room>
      )}
      <div className="pk-foot">
        <Queue threadId={id} queued={queued} waits={making} />
        {provider?.state === 'ready' || provider === undefined ? (
          <Box
            key={id}
            draftKey={`thread ${id}`}
            hint={s.askAnything}
            pictures={provider?.capabilities.includes('images') === true}
            onSend={(text, attachments) => sendToThread(id, text, attachments)}
            chips={
              controls.length === 0 ? undefined : (
                <ControlChips
                  tool={thread.providerId}
                  controls={controls}
                  onPick={(controlId, value) => changeControl(thread, controlId, value)}
                />
              )
            }
          />
        ) : (
          <p className="pk-why">{provider.reason ?? provider.name}</p>
        )}
      </div>
    </>
  );
}

const stopMaking = (threadId: string): void => {
  host.call('code.stopPreparation', { threadId, startNow: false }).catch(sayWhy);
};

export function Working({
  onStop,
  children,
}: {
  readonly onStop?: () => void;
  readonly children: ReactNode;
}) {
  const s = useStrings(pocketStrings);
  return (
    <div className="pk-live" role="status">
      <WorkingIndicator size={14} pattern="work" />
      {children}
      {onStop !== undefined && (
        <button type="button" onClick={onStop}>
          {s.stop}
        </button>
      )}
    </div>
  );
}

/** What waits behind the turn that runs. */
export function Queue({
  threadId,
  queued,
  waits,
}: {
  readonly threadId: string;
  readonly queued: readonly QueuedMessage[];
  /** For its copy of the project, not for a turn. */
  readonly waits: boolean;
}) {
  const s = useStrings(pocketStrings);
  if (queued.length === 0) return null;
  const remove = (id: string): void => {
    const call = waits
      ? host.call('code.editLater', { threadId, id, text: null })
      : host.call('sessions.editQueued', { threadId, queuedId: id, text: null });
    call.catch(sayWhy);
  };
  return (
    <ul className="pk-queue" aria-label={s.inQueue}>
      {queued.map(({ id, text, attachments }) => (
        <li key={id}>
          <Icon name="clock" size={14} />
          <span>{ownWords(text, attachments) || attachments[0]?.path.split(/[\\/]/).at(-1)}</span>
          <button type="button" aria-label={s.removeFromQueue} onClick={() => remove(id)}>
            <Icon name="x" size={14} />
          </button>
        </li>
      ))}
    </ul>
  );
}
