/**
 * The notify domain: provides the `notify` service other domains call, turns
 * existing events into notifications (see `watch.ts`), decides by the rules
 * in `rules.ts` how each reaches the person, and keeps the attention book the
 * tray and the taskbar badge read.
 *
 * Main listens to `notify.shown` (desktop notifications) and
 * `notify.attentionChanged` (tray, badge); the window listens to `shown`
 * (the in-app line, the sound) and `open` (a clicked notification).
 */
import type { DeliveryChoice, Notification, NotifyKind, NotifyTarget } from '../../shared/notify';
import {
  type Decision,
  type NotifyRequest,
  type NotifyService,
  type Presence,
  parsePresence,
  parseRequest,
  parseTarget,
  type Shown,
} from '../../shared/notify';
import { RpcError } from '../../shared/rpc/errors';
import { waitsForPerson } from '../../shared/sessions';
import { parentPortBridge } from '../git/os-bridge';
import { defineDomain } from '../kernel/domain';
import { AttentionBook } from './attention';
import { decide, onScreen, Pace } from './rules';
import { notifyStrings } from './strings';
import { namedNow, Watcher } from './watch';
import { stillDue, Withheld } from './withheld';

/** Decisions kept for the test hook. */
const KEPT = 200;

/** The older shape of the agents domain, read as a request. */
export function fromNotification(notification: Notification): NotifyRequest {
  return {
    kind: notification.urgency === 'high' ? 'needsYou' : 'info',
    title: notification.title,
    body: notification.body,
    target:
      notification.agentId !== null
        ? { kind: 'agent', agentId: notification.agentId, threadId: notification.threadId }
        : notification.threadId !== null
          ? { kind: 'thread', threadId: notification.threadId }
          : null,
    ...(notification.about === undefined ? {} : { about: notification.about }),
  };
}

function isNotification(value: NotifyRequest | Notification): value is Notification {
  return !('kind' in value);
}

export default defineDomain('notify', {
  setup(ctx) {
    const os = parentPortBridge();
    const recording = process.env.COMPLOT_TEST_NOTIFY !== undefined;
    const muted = process.env.COMPLOT_TEST_NOTIFY === 'record';
    const decisions: Decision[] = [];
    const pace = new Pace();
    const withheld = new Withheld();
    let presence: Presence = {
      focused: false,
      visible: false,
      threadId: null,
      agentId: null,
      typedAt: null,
    };
    const raised = new Set<(request: NotifyRequest) => void>();
    let stopped = false;
    let next = 1;

    const choiceOf = (kind: NotifyKind): DeliveryChoice => {
      switch (kind) {
        case 'needsYou':
          return ctx.settings.get('notify.needsYou');
        case 'done':
          return ctx.settings.get('notify.done');
        case 'failed':
          return ctx.settings.get('notify.failed');
        case 'routine':
          return ctx.settings.get('notify.routine');
        case 'info':
          return ctx.settings.get('notify.info');
      }
    };

    const keep = (decision: Decision): void => {
      if (!recording) return;
      decisions.push(decision);
      if (decisions.length > KEPT) decisions.splice(0, decisions.length - KEPT);
    };

    /** A thread's name as it is now; `null` when it cannot be read. */
    const titleOf = (threadId: string): string | null => {
      try {
        return ctx.service('sessions').thread({ id: threadId })?.title ?? null;
      } catch {
        return null;
      }
    };

    const deliver = async (given: NotifyRequest): Promise<boolean> => {
      if (stopped) return false;
      const choice = choiceOf(given.kind);
      // Only asked when it can matter: a round trip to main per notification, never polled.
      const quiet =
        choice !== 'off' && os?.quiet !== undefined ? await os.quiet().catch(() => false) : false;
      if (stopped) return choice !== 'off';
      // Named as it goes out: a name given while it was on its way is the one the person reads.
      const request = namedNow(given, titleOf);
      if (choice === 'desktop') for (const listener of [...raised]) listener(request);
      const now = Date.now();
      const outcome = decide(
        {
          request,
          choice,
          presence,
          sounds: ctx.settings.get('notify.sounds'),
          taskbar: ctx.settings.get('notify.taskbar'),
          quiet,
          now,
        },
        pace,
      );
      if (outcome.reason === 'onScreen' || outcome.reason === 'typing') {
        withheld.hold(request, now);
      }
      keep({
        kind: request.kind,
        title: request.title,
        body: request.body,
        target: request.target,
        reason: outcome.reason,
        sound: outcome.sound,
        at: now,
      });
      if (outcome.delivery !== null) {
        const shown: Shown = {
          id: `n${next++}`,
          kind: request.kind,
          title: request.title,
          body: request.body,
          target: request.target,
          delivery: outcome.delivery,
          sound: outcome.sound,
          flash: outcome.flash,
          muted,
          at: now,
        };
        ctx.emit('shown', shown);
      }
      return choice !== 'off';
    };

    const service: NotifyService = {
      notify: (request) =>
        deliver(isNotification(request) ? fromNotification(request) : request).catch((error) => {
          if (!stopped) ctx.log.warn('notification failed', { error });
          return false;
        }),
      onScreen: (target) => onScreen(target, presence),
      onRaised: (listener) => {
        raised.add(listener);
        return () => raised.delete(listener);
      },
      attendedAt: () =>
        presence.visible && presence.focused
          ? Math.max(presence.activeAt ?? 0, presence.typedAt ?? 0)
          : null,
      waits: (target) => waits(target),
    };
    ctx.provide('notify', service);

    /** Whether what a notification is about still waits for the person. */
    const waits = (target: NotifyTarget): boolean => {
      try {
        if (target.kind === 'agent') {
          return ctx.service('agents').status(target.agentId)?.state === 'waiting';
        }
        if (target.kind === 'desk') return ctx.service('desk').waits(target.id);
        const thread = ctx.service('sessions').thread({ id: target.threadId });
        return thread !== null && waitsForPerson(thread);
      } catch {
        return false;
      }
    };

    /** When a watch stopped, while it still is. */
    const watchStopped = (id: string): number | null => {
      try {
        return ctx.service('agents').watchStopped?.(id) ?? null;
      } catch {
        return null;
      }
    };

    const attention = new AttentionBook((snapshot) => {
      if (!stopped) ctx.emit('attentionChanged', snapshot);
    });
    const watcher = new Watcher({
      sessions: ctx.service('sessions'),
      agents: () => ctx.service('agents'),
      events: {
        statusChanged: (listener) => ctx.listen('agents.statusChanged', listener),
        agentChanged: (listener) => ctx.listen('agents.changed', listener),
        agentRemoved: (listener) => ctx.listen('agents.removed', listener),
        routineChanged: (listener) => ctx.listen('agents.routineChanged', listener),
        runChanged: (listener) => ctx.listen('agents.runChanged', listener),
        deskChanged: (listener) => ctx.listen('desk.changed', listener),
        deskRemoved: (listener) => ctx.listen('desk.removed', listener),
        pullRequestWatch: (listener) => ctx.listen('hosting.watch', listener),
      },
      words: () => notifyStrings[ctx.settings.get('general.language')],
      notify: (request) => void service.notify(request),
      attention,
    });
    try {
      watcher.start();
    } catch (error) {
      ctx.log.error('could not watch threads and agents', { error });
    }

    ctx.onShutdown(() => {
      stopped = true;
      watcher.stop();
    });

    return {
      notify: (params) => {
        const request = parseRequest(params);
        if (request === undefined) throw new RpcError('invalid_params', 'Not a notification');
        return service.notify(request);
      },
      report: (params, peer) => {
        if (peer.kind !== 'window' && peer.kind !== 'test') {
          throw new RpcError('invalid_params', 'Only a window reports what is on screen');
        }
        const next = parsePresence(params);
        if (next === undefined) throw new RpcError('invalid_params', 'Not a presence report');
        presence = next;
        // An ask held back a moment ago, whose target this report says left the screen.
        const due = (request: NotifyRequest) => stillDue(request, { waits, watchStopped });
        for (const request of withheld.release(presence, Date.now(), due)) {
          void service.notify(request);
        }
        // The chief of staff speaks first when the person is active: it hears every report.
        try {
          ctx.service('agents').heard?.(presence);
        } catch (error) {
          ctx.log.warn('the agents did not hear the presence report', { error });
        }
      },
      attention: () => attention.snapshot(),
      opened: (params) => {
        const target = parseTarget((params as { target?: unknown } | null)?.target ?? undefined);
        if (target === undefined || target === null) {
          throw new RpcError('invalid_params', 'Not a target');
        }
        ctx.emit('open', target);
      },
      decisions: () => (recording ? [...decisions] : []),
    };
  },
});
