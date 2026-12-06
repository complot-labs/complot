/**
 * What the thread screen hands its timeline for notices:
 *
 *   const limitActions = useLimitActions(threadId);
 *   <Timeline … {...limitActions} />
 *
 * `noticeChoices` offers, next to a notice that a turn stopped on a plan limit,
 * "Continue at <reset>", "Switch to <model>" and "Hand off to <tool>" (see
 * `model.ts` for when each exists). `onNoticeAction` copies the fix a tool
 * names, for the person to run; the app never runs it.
 *
 * Rows of the timeline draw their choices once, so `noticeChoices` is only
 * present once everything it reads has arrived: its appearing redraws them.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CONTINUE_GRACE_MS } from '../../../shared/limits';
import type { NoticeAction, SessionControl, Thread } from '../../../shared/sessions';
import { host } from '../../lib/host';
import { currentStrings } from '../../lib/i18n';
import { getSetting } from '../../lib/settings';
import { copyText, toast } from '../../ui';
import { listPanelTabs, panel } from '../code/workbench';
import { openThing } from '../notify/seams';
import { clockText } from '../settings/data/usage-model';
import type { NoticeChoice, ThreadActions } from '../thread/context';
import { useUsage } from '../usage/store';
import { type LimitChoice, limitChoices } from './model';
import { dropContinuation, putContinuation, useContinuation } from './store';
import { limitStrings } from './strings';

export type LimitActions = Pick<ThreadActions, 'noticeChoices' | 'onNoticeAction'>;

const words = () => currentStrings(limitStrings);
const clock = (at: number) => clockText(at, Date.now(), getSetting('general.language'));

function failed(error: unknown): void {
  const reason = error instanceof Error ? error.message : String(error);
  toast({ text: `${words().failed}: ${reason}`, tone: 'error' });
}

/**
 * Continue at the reset: scheduled by the host, kept across restarts, cancelable until it runs.
 * It is asked for in the thread, and the thread's own line says it ("Continuing at …"): no toast.
 */
export async function continueAt(threadId: string, at: number): Promise<void> {
  try {
    const continuation = await host.call('limits.continueAt', {
      threadId,
      at: Math.max(at, Date.now()),
    });
    putContinuation(continuation);
  } catch (error) {
    failed(error);
  }
}

export async function cancelContinuation(threadId: string): Promise<void> {
  try {
    await host.call('limits.cancel', { threadId });
    dropContinuation(threadId);
  } catch (error) {
    failed(error);
  }
}

async function switchModel(thread: Thread, control: string, modelId: string, model: string) {
  try {
    await host.call('sessions.updateThread', {
      id: thread.id,
      title: null,
      controls: { ...thread.controls, [control]: modelId },
      cwd: null,
      archived: null,
      unread: null,
    });
    toast({ id: `limits:${thread.id}`, text: words().switched(model) });
  } catch (error) {
    failed(error);
  }
}

async function handOff(threadId: string, providerId: string, tool: string): Promise<void> {
  try {
    const result = await host.call('limits.handOff', { threadId, providerId });
    openThing({ kind: 'thread', threadId: result.threadId });
    toast({
      id: `limits:${threadId}`,
      text: words().handedOff(tool),
      action: {
        label: words().open,
        run: () => openThing({ kind: 'thread', threadId: result.threadId }),
      },
    });
  } catch (error) {
    failed(error);
  }
}

/** The fix a tool names: copied for the person to run; never run by the app. */
async function copyFix(action: NoticeAction): Promise<void> {
  if (!(await copyText(action.command))) return;
  const terminal = listPanelTabs().some((tab) => tab.id === 'terminal');
  toast({
    text: words().copied(action.command),
    ...(terminal
      ? { action: { label: words().openTerminal, run: () => panel.open({ kind: 'terminal' }) } }
      : {}),
  });
}

function choiceOf(
  choice: LimitChoice,
  thread: Thread,
  control: SessionControl | null,
  /** The reset the notice itself writes beside the offers, if it writes one. */
  written: number | null,
): NoticeChoice {
  const s = words();
  switch (choice.kind) {
    case 'continue': {
      // The moment is the reset; the minute of grace before the message goes is not a second
      // time to read. Where the notice already writes that reset, the offer does not repeat it.
      const reset = choice.at - CONTINUE_GRACE_MS;
      return {
        id: 'continue',
        label: reset === written ? s.continueThen : s.continueAt(clock(reset)),
        onSelect: () => void continueAt(thread.id, choice.at),
      };
    }
    case 'switch':
      return {
        id: `switch:${choice.modelId}`,
        label: s.switchTo(choice.model),
        onSelect: () => {
          if (control !== null) void switchModel(thread, control.id, choice.modelId, choice.model);
        },
      };
    case 'handOff':
      return {
        id: `handoff:${choice.providerId}`,
        label: s.handOff(choice.tool),
        onSelect: () => void handOff(thread.id, choice.providerId, choice.tool),
      };
  }
}

/** The thread, kept current by the host's events. */
function useThreadRecord(threadId: string): Thread | null {
  const [thread, setThread] = useState<Thread | null>(null);
  useEffect(() => {
    let live = true;
    setThread(null);
    host
      .call('sessions.thread', { id: threadId })
      .then((found) => {
        if (live) setThread(found);
      })
      .catch(() => undefined);
    const off = host.on('sessions.threadChanged', (changed) => {
      if (changed.id === threadId) setThread(changed);
    });
    return () => {
      live = false;
      off();
    };
  }, [threadId]);
  return thread;
}

export function useLimitActions(threadId: string): LimitActions {
  const thread = useThreadRecord(threadId);
  const { limits, providers } = useUsage();
  const own = limits?.find((entry) => entry.providerId === thread?.providerId);
  // The model list matters only while the tool is at a limit and the turn has stopped.
  const atLimit =
    own !== undefined &&
    (own.state === 'reached' || own.windows.some((window) => window.usedPercent >= 100));
  const needModel = thread !== null && thread.state !== 'running' && atLimit;
  const modelKey = needModel ? `${thread.providerId}:${JSON.stringify(thread.controls)}` : null;
  const [model, setModel] = useState<{ key: string; control: SessionControl | null } | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the key names everything read from the thread
  useEffect(() => {
    if (modelKey === null || thread === null) return;
    let live = true;
    host
      .call('sessions.controls', { providerId: thread.providerId, values: thread.controls })
      .then((controls) => {
        if (live)
          setModel({ key: modelKey, control: controls.find((c) => c.role === 'model') ?? null });
      })
      .catch(() => {
        if (live) setModel({ key: modelKey, control: null });
      });
    return () => {
      live = false;
    };
  }, [modelKey]);

  const control = model !== null && model.key === modelKey ? model.control : null;
  const settled =
    thread !== null &&
    limits !== undefined &&
    providers !== undefined &&
    (modelKey === null || model?.key === modelKey);

  // An offer already taken is not offered again: "Continue at" leaves while one is scheduled.
  const scheduled = useContinuation(threadId) !== null;
  // A row draws its choices once, and again when they appear: when the schedule changes they
  // step out for one render, before anything is painted, and come back as they are now.
  const [drawn, setDrawn] = useState(scheduled);
  useLayoutEffect(() => setDrawn(scheduled), [scheduled]);

  const latest = useRef({ thread, limits, providers, control, scheduled });
  latest.current = { thread, limits, providers, control, scheduled };

  const noticeChoices = useMemo(
    () => (item: Parameters<NonNullable<ThreadActions['noticeChoices']>>[0]) => {
      const current = latest.current;
      if (current.thread === null) return [];
      return limitChoices({
        notice: item.notice,
        thread: current.thread,
        limits: current.limits ?? [],
        providers: current.providers ?? [],
        model: current.control,
        now: Date.now(),
      })
        .filter((choice) => !(choice.kind === 'continue' && current.scheduled))
        .map((choice) =>
          choiceOf(choice, current.thread as Thread, current.control, item.notice.resetsAt),
        );
    },
    [],
  );
  const onNoticeAction = useMemo(
    () => (_itemId: string, action: NoticeAction) => void copyFix(action),
    [],
  );

  return settled && drawn === scheduled ? { noticeChoices, onNoticeAction } : { onNoticeAction };
}
