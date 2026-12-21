/**
 * What the agents domain does for watches beyond storing and looking: makes
 * one (checking what it follows), starts one for an agent's tool (with its
 * first look), ends one, wakes the agent with what changed, and tells the
 * person, once, when a watch stops on its own, reaches its ceiling or ends on
 * its date. The core hands it the few things it needs; nothing here reaches
 * into the core.
 */
import type { Agent, ConnectedApp, Watch, WatchDraft, WatchLook } from '../../shared/agents';
import type { Language } from '../../shared/i18n';
import type { NotifyAbout } from '../../shared/notify';
import { cleanReason, type EndedBy, STALE_DAYS } from '../../shared/routine-life';
import type { MessageOrigin, Notice } from '../../shared/sessions';
import { type AddressPart, watchShapeOf } from '../../shared/watch-kinds';
import type { BrowserService } from '../browser/service';
import type { TurnOutcome } from '../sessions/engine/service';
import { ToolError } from '../tools/types';
import type { Accounts } from './accounts';
import type { AppStore } from './apps';
import { watchForModel } from './framing';
import type { ListedSite } from './sites';
import { watchStrings } from './strings';
import { changeForModel, mailLifeForModel } from './watch-framing';
import { lifeForModel, untilInstant } from './watch-life';
import type { WatchReaders } from './watch-readers';
import type { WatchToolHost } from './watch-tools';
import {
  defaultName,
  isMailWatch,
  publicWatch,
  type Sent,
  type WakeEnd,
  WatchError,
  type WatchNews,
  type WatchRecord,
  type WatchRunner,
  type WatchStore,
} from './watches';

/** How long the form waits for an address it reads once. */
const READ_ADDRESS_MS = 20_000;

/** How long a tool waits for a new watch's first look before it answers anyway. */
const FIRST_LOOK_MS = 40_000;

/**
 * Whether a watch until something happens that saw no change for days asks the person whether to
 * keep it. On: the answer comes back through `agents.answerLife` for kind 'watch', which calls
 * `answerLife` below.
 */
export const STILL_WANTED_ASK = true;

/** A refusal the interface and the tools word (the core's `AgentsError`). */
type Refuse = (code: string, message: string) => Error;

export interface WatchDutiesDeps {
  readonly store: WatchStore;
  readonly runner: () => WatchRunner;
  readonly readers: WatchReaders;
  readonly apps: AppStore;
  readonly accounts: Accounts;
  agent(id: string): Agent | null;
  require(id: string): Agent;
  browser(): BrowserService | null;
  /** Addresses can be read here (the browser's engine, or a stand-in in tests). */
  readsAddresses(): boolean;
  /** A listed service's site (its feed), for a mail watch on a site. */
  site(service: string): ListedSite | null;
  now(): number;
  language(): Language;
  refuse: Refuse;
  emitChanged(watch: Watch): void;
  /** The apps changed (one was switched on for an agent). */
  appsChanged(): void;
  /** A line in a conversation (in place of `replace`, an item of it); its item, if it was written. */
  note(threadId: string, notice: Notice, replace?: string | null): string | null;
  /** One notification; `high` when it waits for the person (shown on the desktop by default). */
  notify(
    agentId: string,
    threadId: string | null,
    text: string,
    urgency?: 'normal' | 'high',
    about?: NotifyAbout,
  ): void;
  /** The agent's main conversation, made if it has none yet. */
  mainThread(agent: Agent): Promise<string>;
  send(threadId: string, text: string, origin: MessageOrigin): Promise<TurnOutcome>;
  /** What the turn a watch started means for what the watch saw. */
  wakeEnd(agentId: string, outcome: TurnOutcome): WakeEnd;
  /** The apps granted to this agent's conversation. */
  granted(agentId: string, threadId: string | null): readonly ConnectedApp[];
}

export class WatchDuties {
  readonly #d: WatchDutiesDeps;
  /** `STILL_WANTED_ASK`, here so a test can ask before the answer is wired. */
  asksStillWanted = STILL_WANTED_ASK;
  readonly #wheres = new Map<string, Promise<{ agent: Agent; threadId: string | null } | null>>();

  constructor(deps: WatchDutiesDeps) {
    this.#d = deps;
  }

  #words() {
    return watchStrings[this.#d.language()];
  }

  #call<T>(work: () => T): T {
    try {
      return work();
    } catch (error) {
      if (error instanceof WatchError) throw this.#d.refuse('agents.invalid', error.message);
      throw error;
    }
  }

  /** Makes a watch, checking what it follows; it looks for the first time soon after. */
  create(draft: WatchDraft): Watch {
    const d = this.#d;
    d.require(draft.agentId);
    const kind = draft.kind ?? 'app';
    const target = draft.target ?? null;
    let app: ConnectedApp | null = null;
    let onSite = false;
    if (kind === 'app') {
      app = draft.appId == null ? null : d.apps.get(draft.appId);
      const mail = target === null || (target.kind === 'app' && target.tool === null);
      const site = app?.transport.kind === 'site' ? app.transport : null;
      if (mail && site !== null) {
        // A site is watched only by the agent whose browser is signed in to it, and only if it lists mail.
        const listed = site.service === null ? null : d.site(site.service);
        if (site.agentId !== draft.agentId || (listed?.site.feed ?? null) === null) {
          throw d.refuse('agents.invalid', 'This site cannot be watched by this agent');
        }
        onSite = true;
      } else if (
        app === null ||
        (app.transport.kind !== 'account' && app.transport.kind !== 'key')
      ) {
        throw d.refuse(
          'agents.invalid',
          'A watch needs an app signed in with its own account or connected with a key',
        );
      }
    } else {
      if (target === null || target.kind !== kind) {
        throw d.refuse('agents.invalid', 'Say what the watch follows');
      }
      if (!('url' in target) || !/^https?:\/\//i.test(target.url)) {
        throw d.refuse('agents.invalid', 'A watch reads an http or https address');
      }
      const browser = d.browser();
      const reads = kind === 'page' ? browser?.available === true : d.readsAddresses();
      if (!reads) {
        throw d.refuse('agents.invalid', 'Pages and addresses are watched only inside the app');
      }
    }
    const name = draft.name?.trim() || defaultName(target, app);
    // In an agent's computer, sending and deleting always ask; a page or an address only reads.
    const actsFreely = kind === 'app' && !onSite && draft.actsFreely === true;
    const watch = this.#call(() =>
      d.store.create({ ...draft, kind, target, name, actsFreely }, d.now()),
    );
    // A watch wakes its agent to act on what arrived: the app it watches is switched on for it.
    const reaches = app?.grants.some(
      (grant) => grant.kind === 'agent' && grant.agentId === draft.agentId,
    );
    if (kind === 'app' && !onSite && app !== null && reaches !== true) {
      d.apps.grant(app.id, { kind: 'agent', agentId: draft.agentId }, true, d.now());
      d.appsChanged();
    }
    d.emitChanged(publicWatch(watch));
    d.runner().changed();
    return publicWatch(watch);
  }

  /** Switches a watch on or off; on again after it ended is Start again, if its end is still ahead. */
  setActive(id: string, active: boolean): Watch {
    const d = this.#d;
    const current = d.store.get(id);
    if (current === null) throw d.refuse('agents.not_found', `No watch ${id}`);
    if (
      active &&
      current.ended !== null &&
      current.life?.kind === 'until' &&
      untilInstant(current.life.at) < d.now()
    ) {
      throw d.refuse('agents.invalid', 'Its end date passed. Change it first.');
    }
    const watch = this.#call(() => d.store.setActive(id, active, d.now()));
    d.emitChanged(publicWatch(watch));
    d.runner().changed();
    return publicWatch(watch);
  }

  /** Ends a watch of this agent, by its id or its name; kept, with why. */
  end(agentId: string, idOrName: string, reason: string, by: EndedBy): Watch {
    const d = this.#d;
    const wanted = idOrName.trim().toLowerCase();
    const mine = d.store.list(agentId).filter((w) => w.ended === null);
    const watch =
      mine.find((w) => w.id === idOrName) ?? mine.find((w) => w.name.toLowerCase() === wanted);
    if (watch === undefined) {
      const names = mine.map((w) => `“${w.name}”`);
      throw d.refuse(
        'agents.invalid',
        names.length === 0
          ? 'You have no watches running.'
          : `No watch named ${idOrName}. Yours: ${names.join(', ')}.`,
      );
    }
    const ended = d.store.end(watch.id, { at: d.now(), by, reason: cleanReason(reason) });
    d.emitChanged(publicWatch(ended));
    d.runner().changed();
    void this.ended(ended);
    return publicWatch(ended);
  }

  /** A watch an agent starts: made, then its first look, so the tool can say what it reads now. */
  async start(
    draft: WatchDraft & { readonly name: string },
    signal: AbortSignal,
  ): Promise<{ readonly watch: Watch; readonly look: WatchLook | null }> {
    const d = this.#d;
    const made = this.create(draft);
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      d.runner().lookNow(made.id),
      new Promise((resolve) => {
        timer = setTimeout(resolve, FIRST_LOOK_MS);
        signal.addEventListener('abort', () => resolve(null), { once: true });
      }),
    ]).finally(() => clearTimeout(timer));
    const look = d.store.looks(made.id, 1)[0] ?? null;
    if (look?.outcome === 'failed' && look.reason === 'blocked') {
      // A site the person blocked is not watched: nothing is kept.
      d.store.remove(made.id);
      d.runner().changed();
      throw new ToolError('This site is blocked for you, so it cannot be watched.');
    }
    const watch = d.store.get(made.id);
    return { watch: publicWatch(watch ?? (made as WatchRecord)), look };
  }

  /** A watch's wake, in the agent's main conversation, marked as the watch's. */
  async wake(watch: WatchRecord, news: WatchNews): Promise<Sent> {
    const d = this.#d;
    const agent = d.agent(watch.agentId);
    if (agent === null || agent.paused) throw d.refuse('agents.paused', 'The agent is paused');
    const threadId = await d.mainThread(agent);
    const life = lifeForModel(watch.reason, watch.life, d.now());
    let text: string;
    let count: number;
    let change: string | null;
    if (news.kind === 'arrived') {
      const told = watchForModel(
        news.app.name,
        news.found.map((item) => item.data),
        watch.instruction,
        news.app.transport.kind === 'site' ? news.app.transport.url : null,
      );
      text =
        watch.reason === null && watch.life === null
          ? told
          : `${told}\n\n${mailLifeForModel(watch.name, life)}`;
      count = news.found.length;
      change = null;
    } else {
      const app = watch.appId === null ? null : d.apps.get(watch.appId);
      const target = watch.target;
      const where =
        target === null || target.kind === 'app'
          ? `${app?.name ?? watch.name}${target?.kind === 'app' && target.tool !== null ? ` (${target.tool})` : ''}`
          : target.url;
      text = changeForModel({
        name: watch.name,
        kind: watch.kind,
        where,
        test: watch.test,
        before: news.before,
        after: news.after,
        line: news.line,
        added: news.added,
        removed: news.removed,
        instruction: watch.instruction,
        life,
      });
      const list = news.after.ids !== null;
      count = list ? news.added.length : 1;
      change = news.line;
    }
    const done = d
      .send(threadId, text, {
        kind: 'watch',
        watchId: watch.id,
        app: watch.name,
        count,
        said: watch.instruction,
        on: watch.kind,
        shape: watchShapeOf(watch),
        change,
      })
      .catch(
        // Refused before a turn began (the agent was paused just then), or the tool's own words.
        (error: unknown): TurnOutcome => ({
          threadId,
          turnId: null,
          status: 'failed',
          text: '',
          error: error instanceof Error ? error.message : String(error),
        }),
      )
      .then((outcome) => d.wakeEnd(watch.agentId, outcome));
    return { threadId, done };
  }

  /** Where the agent talks: its main conversation, made if it has none yet; `null` if it cannot be. */
  /**
   * Where an agent's watches speak: its main conversation, made if it has none. Asked for by
   * several watches at once (two stop together), it is made once.
   */
  #where(agentId: string): Promise<{ agent: Agent; threadId: string | null } | null> {
    const pending = this.#wheres.get(agentId);
    if (pending !== undefined) return pending;
    const where = (async () => {
      const agent = this.#d.agent(agentId);
      if (agent === null) return null;
      try {
        return { agent, threadId: await this.#d.mainThread(agent) };
      } catch {
        return { agent, threadId: agent.mainThreadId };
      }
    })().finally(() => this.#wheres.delete(agentId));
    this.#wheres.set(agentId, where);
    return where;
  }

  /** It stopped looking on its own: one line where the agent talks, and one notification. */
  async stopped(watch: WatchRecord): Promise<void> {
    const d = this.#d;
    const where = await this.#where(watch.agentId);
    if (where === null || watch.stopped === null) return;
    const { agent, threadId } = where;
    const w = this.#words();
    const text =
      watch.stopped.reason === 'signedOut'
        ? w.stoppedSignedOut(watch.name, agent.name)
        : watch.stopped.reason === 'blocked'
          ? w.stoppedBlocked(watch.name, agent.name)
          : watch.stopped.reason === 'gone'
            ? w.stoppedGone(watch.name, agent.name)
            : watch.stopped.reason === 'turns'
              ? w.stoppedTurns(watch.name, agent.name)
              : w.stoppedFailing(watch.name);
    if (threadId !== null) {
      d.note(threadId, {
        level: 'warn',
        code: 'watchStopped',
        text,
        resetsAt: null,
        subject: { kind: 'watch', id: watch.id },
      });
    }
    // It looks no more until the person does the one thing: said as what needs them.
    d.notify(agent.id, threadId, text, 'high', {
      kind: 'watch',
      id: watch.id,
      stoppedAt: watch.stopped.at,
    });
  }

  /**
   * It looked. A watch until something happens whose thing has not changed for days never wakes
   * its agent, so the agent never gets to end it: the person is asked once whether to keep it,
   * with no model turn (as a routine that keeps finding nothing is).
   */
  looked(id: string): void {
    const d = this.#d;
    const watch = d.store.get(id);
    const now = d.now();
    if (!this.asksStillWanted || watch === null || !staleWatch(watch, now)) return;
    // Marked before anything is awaited: the next look does not ask again.
    d.store.setAsked(watch.id, { at: now, notice: null });
    void this.#askStillWanted(watch, now);
  }

  async #askStillWanted(watch: WatchRecord, now: number): Promise<void> {
    const d = this.#d;
    const where = await this.#where(watch.agentId);
    if (where === null) return;
    const { agent, threadId } = where;
    const w = this.#words();
    const text = w.stillWanted(watch.name);
    const reason = w.staleReason(quietDays(watch, now));
    const item =
      threadId === null ? null : d.note(threadId, stillWantedNotice(watch, text, reason, null));
    d.store.setAsked(watch.id, {
      at: now,
      notice: threadId === null || item === null ? null : `${threadId}:${item}`,
    });
    d.notify(agent.id, threadId, `${text} ${reason}`);
  }

  /** The person answered "Keep watching?". Keep: never asked again. End: it ends, by the person. */
  answerLife(id: string, noticeId: string, answer: 'keep' | 'end'): Watch {
    const d = this.#d;
    const watch = d.store.get(id);
    if (watch === null) throw d.refuse('agents.not_found', `No watch ${id}`);
    const asked = watch.asked;
    const [thread, item] = asked?.notice?.split(':') ?? [];
    if (asked === null || thread === undefined || item !== noticeId || watch.ended !== null) {
      throw d.refuse('agents.invalid', 'This question is not open');
    }
    const w = this.#words();
    d.note(
      thread,
      stillWantedNotice(
        watch,
        w.stillWanted(watch.name),
        w.staleReason(quietDays(watch, asked.at)),
        answer,
      ),
      item,
    );
    if (answer === 'keep') return publicWatch(watch);
    const ended = d.store.end(watch.id, { at: d.now(), by: 'person', reason: w.endedByYou });
    d.emitChanged(publicWatch(ended));
    d.runner().changed();
    return publicWatch(ended);
  }

  /** It reached its ceiling for the hour: said once, where the agent talks. */
  async ceiling(watch: WatchRecord): Promise<void> {
    const d = this.#d;
    const where = await this.#where(watch.agentId);
    if (where?.threadId == null) return;
    d.note(where.threadId, {
      level: 'info',
      code: 'watchCeiling',
      // Only a watch with a limit reaches it.
      text: this.#words().ceiling(watch.name, watch.perHour ?? 0),
      resetsAt: null,
      subject: { kind: 'watch', id: watch.id },
    });
  }

  /**
   * It ended. Its date came: one line and one notification, no turn. The agent
   * ended it: one line with its last word. It told once: its wake says it all.
   */
  async ended(watch: WatchRecord): Promise<void> {
    const d = this.#d;
    const ending = watch.ended;
    if (ending === null || ending.by === 'ran') return;
    const where = await this.#where(watch.agentId);
    if (where === null) return;
    const { agent, threadId } = where;
    const w = this.#words();
    // A line after a middle dot ends with no period of its own (the agent's words may carry one).
    const reason = noFinalPeriod(
      ending.by === 'date' ? w.endedByDate : ending.reason === '' ? w.endedByAgent : ending.reason,
    );
    const text = `${w.ended(watch.name)} · ${reason}`;
    if (threadId !== null) {
      d.note(threadId, {
        level: 'info',
        code: 'ended',
        text,
        resetsAt: null,
        subject: { kind: 'watch', id: watch.id },
        life: { kind: 'watch', name: watch.name, reason, shape: watchShapeOf(watch) },
      });
    }
    if (ending.by === 'date') d.notify(agent.id, threadId, text);
  }

  /** An address read once for the form, in the agent's own browser profile: the parts it offers. */
  async readAddress(agentId: string, url: string): Promise<AddressPart[]> {
    const d = this.#d;
    d.require(agentId);
    if (!d.readsAddresses()) {
      throw d.refuse('agents.invalid', 'Addresses are read only inside the app');
    }
    try {
      return await d.readers.parts(agentId, url, AbortSignal.timeout(READ_ADDRESS_MS));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw d.refuse('agents.invalid', message.slice(0, 200));
    }
  }

  /** Opens what a page or an address watch reads in its agent's browser, held by the person. */
  async openPage(id: string): Promise<{ readonly tabId: string }> {
    const d = this.#d;
    const watch = d.store.get(id);
    const target = watch?.target ?? null;
    if (watch === null || target === null || target.kind === 'app') {
      throw d.refuse('agents.invalid', 'This watch has no page');
    }
    const browser = d.browser();
    if (browser === null || !browser.available) {
      throw d.refuse('agents.invalid', 'The agent’s computer runs only inside the app');
    }
    const tab = await browser.openHeld(`agent:${watch.agentId}`, target.url);
    // Signed out: the person signs in there, and the watch starts again when they hand the page
    // back (or close it). Not before: a check while they sign in would only fail again.
    if (watch.stopped?.reason !== 'signedOut') return { tabId: tab.id };
    const off = browser.subscribe((event) => {
      if (event.tabId !== tab.id || event.tab?.held === true) return;
      off();
      const now = d.store.get(id);
      if (now?.stopped?.reason === 'signedOut' && now.ended === null) this.setActive(id, true);
    });
    return { tabId: tab.id };
  }

  /** What the watch tools ask of the domain. */
  toolHost(): WatchToolHost {
    const d = this.#d;
    return {
      watches: (agentId) => d.store.list(agentId).map(publicWatch),
      start: (draft, signal) => this.start(draft, signal),
      end: (agentId, id, reason) => this.end(agentId, id, reason, 'agent'),
      partOf: async (call, what, tabId) => {
        const browser = d.browser();
        if (browser?.partOf === undefined || !browser.available) {
          throw new ToolError('Your browser is not available here.');
        }
        return browser.partOf(call, what, tabId);
      },
      apps: (agentId, threadId) =>
        d
          .granted(agentId, threadId)
          .filter(
            (app) =>
              (app.transport.kind === 'account' || app.transport.kind === 'key') &&
              app.signIn?.state === 'connected',
          ),
      appTools: (app, signal) => d.accounts.tools(app, signal),
      describe: (watch) => describeWatch(watch, d.now()),
    };
  }
}

const DAY = 24 * 60 * 60_000;

/** Since when nothing it follows changed: its last change, else when it began. */
const quietSince = (watch: WatchRecord): number => watch.changedAt ?? watch.createdAt;

const quietDays = (watch: WatchRecord, now: number): number =>
  Math.max(1, Math.floor((now - quietSince(watch)) / DAY));

/** One line said after a middle dot: no final period (an ellipsis stays). */
export function noFinalPeriod(text: string): string {
  return text
    .trim()
    .replace(/(?<!\.)\.$/u, '')
    .trimEnd();
}

/** A watch until something happens, looking, never asked, with no change for `STALE_DAYS` days. */
export function staleWatch(watch: WatchRecord, now: number): boolean {
  return (
    watch.life?.kind === 'when' &&
    watch.active &&
    watch.ended === null &&
    watch.stopped === null &&
    watch.asked === null &&
    now - quietSince(watch) >= STALE_DAYS * DAY
  );
}

function stillWantedNotice(
  watch: WatchRecord,
  text: string,
  reason: string,
  answer: 'keep' | 'end' | null,
): Notice {
  return {
    level: 'info',
    code: 'stillWanted',
    text,
    resetsAt: null,
    subject: { kind: 'watch', id: watch.id },
    life: { kind: 'watch', name: watch.name, reason, answer },
  };
}

const clip = (value: string, limit: number): string => {
  const line = value.replace(/\s+/g, ' ').trim();
  return line.length <= limit ? line : `${line.slice(0, limit - 1)}…`;
};

function pace(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  return `${Math.round(seconds / 3600)} h`;
}

/** A watch in one line for a model: what, how often, its state, what it read, why and until when. */
export function describeWatch(watch: Watch, now: number): string {
  const target = watch.target;
  const what =
    target === null || target.kind === 'app'
      ? `app${target?.kind === 'app' && target.tool !== null ? ` tool ${target.tool}` : ''}`
      : `${target.kind} ${target.url}`;
  const test =
    watch.test.kind === 'changes'
      ? 'any change'
      : watch.test.kind === 'gains'
        ? 'a new item'
        : 'text' in watch.test
          ? `${watch.test.kind} "${watch.test.text}"`
          : `${watch.test.kind} ${watch.test.value}`;
  const life =
    watch.life === null
      ? 'until stopped'
      : watch.life.kind === 'once'
        ? 'once'
        : watch.life.kind === 'always'
          ? 'always'
          : watch.life.kind === 'until'
            ? `until ${watch.life.at.replace('T', ' ')}`
            : `until ${watch.life.condition}`;
  const state =
    watch.ended !== null
      ? 'ended'
      : watch.stopped !== null
        ? `stopped (${watch.stopped.reason})`
        : watch.active
          ? 'on'
          : 'off';
  const looked =
    watch.lastLookAt === null
      ? 'not looked yet'
      : `looked ${pace(Math.max(1, Math.round((now - watch.lastLookAt) / 1000)))} ago`;
  const parts = [
    `"${watch.name}"`,
    what,
    `every ${pace(watch.everySeconds)}`,
    `wakes on ${test}`,
    watch.perHour === null ? 'no limit' : `at most ${watch.perHour} wakes an hour`,
    state,
    looked,
  ];
  if (watch.reading !== null) parts.push(`reads "${clip(watch.reading, 160)}"`);
  if (watch.reason !== null) parts.push(`why: ${watch.reason}`);
  parts.push(`lasts ${life}`);
  return parts.join(' · ');
}

export { isMailWatch };
