/**
 * The sign-ins under way, one per tool and home at most (the tool's own, or an account the person
 * added). Each runs its tool's own command (`runner.ts`),
 * shows the person what the tool needs (its page, a code, a question), and when the command ends
 * well asks the tool again who is signed in: only a tool that then says someone is in ends the
 * sign-in as done. Anything else stays on screen as a failure, in the app's words, until the
 * person tries again or puts it away. After stop nothing is started or published.
 */
import { OWN_HOME, type SignIn, type SignInFailure } from '../../shared/accounts';
import { shownDetail } from './parse';
import type { SignInPlan } from './plans';
import type { SignInEnd, SignInProcess, SignInView } from './runner';

export interface SignInsOptions {
  /** How this tool signs in from the app now, in that home; `null` when it cannot. */
  readonly plan: (providerId: string, homeId: string) => Promise<SignInPlan | null>;
  readonly start: (plan: SignInPlan, onView: (view: SignInView) => void) => SignInProcess;
  /** Asks the tool again who is signed in, in that home. */
  readonly refresh: (
    providerId: string,
    homeId: string,
  ) => Promise<{ readonly state: string } | null>;
  readonly openUrl: (url: string) => Promise<void>;
  readonly emit: (signIn: SignIn) => void;
  readonly ended: (providerId: string, homeId: string, signedIn: boolean) => void;
  readonly log: { warn(message: string, data?: Record<string, unknown>): void };
  readonly now?: () => number;
}

interface Entry {
  state: SignIn;
  run: SignInProcess | null;
}

export class SignInError extends Error {
  constructor(
    readonly code: 'noWay' | 'stopped',
    message: string,
  ) {
    super(message);
  }
}

function failureOf(end: SignInEnd): SignInFailure {
  switch (end.how) {
    case 'timeout':
      return 'timeout';
    case 'terminal':
      return 'terminal';
    case 'notStarted':
      return 'notStarted';
    default:
      return 'exit';
  }
}

function keyOf(providerId: string, homeId: string): string {
  return `${providerId}\n${homeId}`;
}

export class SignIns {
  readonly #options: SignInsOptions;
  readonly #entries = new Map<string, Entry>();
  #stopped = false;

  constructor(options: SignInsOptions) {
    this.#options = options;
  }

  list(): SignIn[] {
    return [...this.#entries.values()].map((entry) => entry.state);
  }

  #set(entry: Entry, patch: Partial<SignIn>): void {
    entry.state = { ...entry.state, ...patch };
    if (!this.#stopped) this.#options.emit(entry.state);
  }

  async start(providerId: string, homeId: string = OWN_HOME): Promise<SignIn> {
    if (this.#stopped) throw new SignInError('stopped', 'The app is stopping');
    const key = keyOf(providerId, homeId);
    const current = this.#entries.get(key);
    if (current !== undefined && current.state.phase !== 'failed') return current.state;
    const plan = await this.#options.plan(providerId, homeId);
    if (plan === null || plan.launch === null) {
      throw new SignInError('noWay', `${providerId} does not sign in from the app`);
    }
    // Asked twice while the plan was read: the first one stands.
    const raced = this.#entries.get(key);
    if (raced !== undefined && raced.state.phase !== 'failed') return raced.state;
    if (plan.alone === true) {
      // The tool itself would cancel the other one (Codex: "Login cancelled"); the newer stands.
      const others = [...this.#entries.values()].filter(
        (other) => other.state.providerId === providerId && other.state.homeId !== homeId,
      );
      await Promise.all(others.map((other) => this.cancel(providerId, other.state.homeId)));
      if (this.#stopped) throw new SignInError('stopped', 'The app is stopping');
      const late = this.#entries.get(key);
      if (late !== undefined && late.state.phase !== 'failed') return late.state;
    }
    const entry: Entry = {
      state: {
        providerId,
        homeId,
        phase: 'starting',
        startedAt: (this.#options.now ?? Date.now)(),
        url: null,
        code: null,
        question: null,
        failure: null,
        detail: null,
        exitCode: null,
      },
      run: null,
    };
    this.#entries.set(key, entry);
    if (!this.#stopped) this.#options.emit(entry.state);
    const run = this.#options.start(plan, (view) => {
      if (this.#entries.get(key) !== entry || entry.state.phase === 'checking') return;
      this.#set(entry, {
        phase: view.question !== null ? 'question' : 'waiting',
        url: view.url,
        code: view.code,
        question: view.question,
      });
    });
    entry.run = run;
    void run.ended.then((end) => this.#end(key, entry, end));
    return entry.state;
  }

  async #end(key: string, entry: Entry, end: SignInEnd): Promise<void> {
    const { providerId, homeId } = entry.state;
    if (this.#stopped || this.#entries.get(key) !== entry) return;
    const output = entry.run?.output() ?? '';
    entry.run = null;
    if (end.how === 'stopped') return;
    if (end.how === 'exit' && end.code === 0) {
      this.#set(entry, { phase: 'checking', question: null });
      let status: { readonly state: string } | null = null;
      try {
        status = await this.#options.refresh(providerId, homeId);
      } catch (error) {
        this.#options.log.warn('sign-in: the tools could not be read again', { error });
      }
      if (this.#stopped || this.#entries.get(key) !== entry) return;
      if (status?.state === 'ready') {
        this.#entries.delete(key);
        this.#options.ended(providerId, homeId, true);
        return;
      }
      this.#set(entry, {
        phase: 'failed',
        failure: 'notSignedIn',
        detail: shownDetail(output),
        exitCode: 0,
      });
      return;
    }
    this.#set(entry, {
      phase: 'failed',
      question: null,
      failure: failureOf(end),
      detail: end.error ?? shownDetail(output),
      exitCode: end.how === 'exit' ? end.code : null,
    });
  }

  answer(providerId: string, answer: string, homeId: string = OWN_HOME): void {
    const entry = this.#entries.get(keyOf(providerId, homeId));
    if (entry?.run == null || entry.state.phase !== 'question') return;
    entry.run.answer(answer);
  }

  async cancel(providerId: string, homeId: string = OWN_HOME): Promise<void> {
    const key = keyOf(providerId, homeId);
    const entry = this.#entries.get(key);
    if (entry === undefined) return;
    this.#entries.delete(key);
    const run = entry.run;
    entry.run = null;
    // Said at once: stopping the program and everything it started can take a moment.
    if (!this.#stopped) this.#options.ended(providerId, homeId, false);
    if (run !== null) await run.stop();
  }

  /** Puts a failed sign-in away. */
  dismiss(providerId: string, homeId: string = OWN_HOME): void {
    const key = keyOf(providerId, homeId);
    const entry = this.#entries.get(key);
    if (entry === undefined || entry.state.phase !== 'failed') return;
    this.#entries.delete(key);
    if (!this.#stopped) this.#options.ended(providerId, homeId, false);
  }

  /** Whether a sign-in is under way in that home (an added account cannot go while it is). */
  busy(providerId: string, homeId: string): boolean {
    return this.#entries.has(keyOf(providerId, homeId));
  }

  async openPage(providerId: string, homeId: string = OWN_HOME): Promise<void> {
    const url = this.#entries.get(keyOf(providerId, homeId))?.state.url ?? null;
    if (url === null) return;
    await this.#options.openUrl(url);
  }

  /** The app is stopping: every sign-in stops with what it started; nothing is published after. */
  async stop(): Promise<void> {
    this.#stopped = true;
    const runs = [...this.#entries.values()].flatMap((entry) => (entry.run ? [entry.run] : []));
    this.#entries.clear();
    await Promise.all(runs.map((run) => run.stop()));
  }
}
