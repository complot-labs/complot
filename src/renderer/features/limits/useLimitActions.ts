/**
 * What the thread screen hands its timeline for notices:
 *
 *   const limitActions = useLimitActions(threadId);
 *   <Timeline … {...limitActions} />
 *
 * `noticeChoices` offers, next to a notice that a turn stopped on a plan limit,
 * "Continue at <reset>", "Use another account", "Switch to <model>" and "Go on
 * with <tool>" (see `model.ts` for when each exists). Every one goes on in the
 * same thread. Given the thread's items, a notice the thread has moved on from
 * (a line of another tool, model or account after it) offers nothing.
 * `onNoticeAction` copies the fix a tool names, for the person to run; the app
 * never runs it.
 *
 * Rows of the timeline draw their choices once, so `noticeChoices` is only
 * present once everything it reads has arrived: its appearing redraws them.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { OWN_HOME } from '../../../shared/accounts';
import type { AgentPatch } from '../../../shared/agents';
import { CONTINUE_GRACE_MS } from '../../../shared/limits';
import {
  type Item,
  type NoticeAction,
  ownStatusOf,
  type ProviderLimits,
  type ProviderStatus,
  type SessionControl,
  type Thread,
} from '../../../shared/sessions';
import { host } from '../../lib/host';
import { currentStrings } from '../../lib/i18n';
import { getSetting } from '../../lib/settings';
import { copyText, toast } from '../../ui';
import { inUseOf, switchAccount, useAccounts } from '../accounts/store';
import { listPanelTabs, panel } from '../code/workbench';
import { clockText } from '../settings/data/usage-model';
import type { NoticeChoice, ThreadActions } from '../thread/context';
import { useUsage } from '../usage/store';
import { hasRoom, type LimitChoice, limitChoices } from './model';
import { failed, moveThread } from './move';
import { continuationOf, dropContinuation, putContinuation, useContinuation } from './store';
import { limitStrings } from './strings';

export type LimitActions = Pick<ThreadActions, 'noticeChoices' | 'onNoticeAction'>;

const words = () => currentStrings(limitStrings);
const clock = (at: number) => clockText(at, Date.now(), getSetting('general.language'));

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

const KEEP: AgentPatch = {
  name: null,
  role: null,
  color: null,
  faceSeed: null,
  instructions: null,
  providerId: null,
  controls: null,
  browserMode: null,
  tools: null,
  folders: null,
  pinned: null,
};

/**
 * An agent moves as a whole (its tool, its model) and its conversations go on in place: the
 * line the host writes in each says on what. Nothing else to show.
 */
async function moveAgent(agentId: string, change: Partial<AgentPatch>): Promise<void> {
  try {
    await host.call('agents.update', { id: agentId, patch: { ...KEEP, ...change } });
  } catch (error) {
    failed(error);
  }
}

/**
 * The account in use of a tool goes to another; every conversation goes on with it, and each
 * says so with its own line. A continuation for the old account's reset is moot.
 */
async function takeAccount(threadId: string, providerId: string, homeId: string): Promise<void> {
  try {
    await switchAccount(providerId, homeId);
  } catch (error) {
    failed(error);
    return;
  }
  if (continuationOf(threadId) !== null) await cancelContinuation(threadId);
}

type AccountsState = ReturnType<typeof useAccounts>;

/**
 * The tool's limits as the account in use reports them: an added account's own figure, never
 * the tool's own account's (an agent's limit is the account's it runs on).
 */
function inUseLimits(
  accounts: AccountsState,
  limits: readonly ProviderLimits[],
  providerId: string,
): readonly ProviderLimits[] {
  const inUse = inUseOf(accounts, providerId);
  if (inUse === OWN_HOME) return limits;
  const home = accounts.homes.find((entry) => entry.id === inUse);
  return limits.flatMap((entry) =>
    entry.providerId !== providerId
      ? [entry]
      : home?.limits == null
        ? []
        : [{ ...home.limits, providerId }],
  );
}

/** Another signed-in account of the tool with room, other than the one in use. */
function otherAccountOf(
  accounts: AccountsState,
  limits: readonly ProviderLimits[],
  providers: readonly ProviderStatus[],
  providerId: string,
): string | null {
  const inUse = inUseOf(accounts, providerId);
  const added = accounts.homes.filter((home) => home.providerId === providerId && !home.removed);
  const own = providers.find((provider) => provider.id === providerId);
  const ownLimits = limits.find((entry) => entry.providerId === providerId);
  // The tool's own account, signed in by itself (not only through an added one).
  const ownReady = own !== undefined && ownStatusOf(own).state === 'ready';
  if (inUse !== OWN_HOME && ownReady && hasRoom(ownLimits)) return OWN_HOME;
  const other = added.find(
    (home) => home.id !== inUse && home.state === 'ready' && hasRoom(home.limits ?? undefined),
  );
  return other?.id ?? null;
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
  // Every conversation goes on in place: an agent moves as a whole, a Code thread by itself.
  const agentId = thread.scope.kind === 'agent' ? thread.scope.agentId : null;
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
          if (control === null) return;
          if (agentId !== null) {
            void moveAgent(agentId, { controls: { [control.id]: choice.modelId } });
          } else void moveThread(thread.id, thread.providerId, choice.modelId);
        },
      };
    case 'handOff':
      return {
        id: `handoff:${choice.providerId}`,
        label: s.goOnWith(choice.tool),
        onSelect: () => {
          if (agentId !== null) void moveAgent(agentId, { providerId: choice.providerId });
          else void moveThread(thread.id, choice.providerId);
        },
      };
    case 'account':
      return {
        id: `account:${choice.homeId}`,
        label: s.otherAccount,
        onSelect: () => void takeAccount(thread.id, thread.providerId, choice.homeId),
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

/** Lines that say the thread went on with another tool, model or account from there. */
const MOVED = new Set(['continuedOn', 'accountChanged']);

/** The place of the latest such line in the thread; 0 when there is none. */
function lastMove(items: readonly Item[] | undefined): number {
  if (items === undefined) return 0;
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item?.kind === 'notice' && MOVED.has(item.notice.code)) return item.seq;
  }
  return 0;
}

/**
 * `items`: the thread's items as the screen holds them, so a limit the thread has gone on from
 * offers nothing. Without them every limit notice offers what applies now.
 */
export function useLimitActions(threadId: string, items?: readonly Item[]): LimitActions {
  const thread = useThreadRecord(threadId);
  const usage = useUsage();
  const accounts = useAccounts();
  const providers = usage.providers;
  // A thread runs on the account in use of its tool: its limit is that account's.
  const limits =
    thread !== null && usage.limits !== undefined
      ? inUseLimits(accounts, usage.limits, thread.providerId)
      : usage.limits;
  const otherAccount =
    thread !== null && usage.limits !== undefined && providers !== undefined
      ? otherAccountOf(accounts, usage.limits, providers, thread.providerId)
      : null;
  const movedAt = lastMove(items);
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
  // A row draws its choices once, and again when they appear: when the schedule changes, or the
  // thread goes on with something else, they step out for one render, before anything is
  // painted, and come back as they are now.
  const drawKey = `${scheduled}|${movedAt}`;
  const [drawn, setDrawn] = useState(drawKey);
  useLayoutEffect(() => setDrawn(drawKey), [drawKey]);

  const latest = useRef({ thread, limits, providers, control, scheduled, otherAccount, movedAt });
  latest.current = { thread, limits, providers, control, scheduled, otherAccount, movedAt };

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
        otherAccount: current.otherAccount,
        moved: current.movedAt > item.seq,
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

  return settled && drawn === drawKey ? { noticeChoices, onNoticeAction } : { onNoticeAction };
}
