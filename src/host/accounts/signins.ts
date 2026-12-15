/**
 * The sign-ins under way, one per tool at most. Each runs its tool's own command (`runner.ts`),
 * shows the person what the tool needs (its page, a code, a question), and when the command ends
 * well asks the tool again who is signed in: only a tool that then says someone is in ends the
 * sign-in as done. Anything else stays on screen as a failure, in the app's words, until the
 * person tries again or puts it away. After stop nothing is started or published.
 */
import type { SignIn, SignInFailure } from '../../shared/accounts';
import type { ProviderStatus } from '../../shared/sessions';
import { shownDetail } from './parse';
import type { SignInPlan } from './plans';
import type { SignInEnd, SignInProcess, SignInView } from './runner';

export interface SignInsOptions {
  /** How this tool signs in from the app now; `null` when it cannot. */
  readonly plan: (providerId: string) => Promise<SignInPlan | null>;
  readonly start: (plan: SignInPlan, onView: (view: SignInView) => void) => SignInProcess;
  /** Asks every tool again and gives this one's status. */
  readonly refresh: (providerId: string) => Promise<ProviderStatus | null>;
  readonly openUrl: (url: string) => Promise<void>;
  readonly emit: (signIn: SignIn) => void;
  readonly ended: (providerId: string, signedIn: boolean) => void;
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

  async start(providerId: string): Promise<SignIn> {
    if (this.#stopped) throw new SignInError('stopped', 'The app is stopping');
    const current = this.#entries.get(providerId);
    if (current !== undefined && current.state.phase !== 'failed') return current.state;
    const plan = await this.#options.plan(providerId);
    if (plan === null || plan.launch === null) {
      throw new SignInError('noWay', `${providerId} does not sign in from the app`);
    }
    // Asked twice while the plan was read: the first one stands.
    const raced = this.#entries.get(providerId);
    if (raced !== undefined && raced.state.phase !== 'failed') return raced.state;
    const entry: Entry = {
      state: {
        providerId,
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
    this.#entries.set(providerId, entry);
    if (!this.#stopped) this.#options.emit(entry.state);
    const run = this.#options.start(plan, (view) => {
      if (this.#entries.get(providerId) !== entry || entry.state.phase === 'checking') return;
      this.#set(entry, {
        phase: view.question !== null ? 'question' : 'waiting',
        url: view.url,
        code: view.code,
        question: view.question,
      });
    });
    entry.run = run;
    void run.ended.then((end) => this.#end(providerId, entry, end));
    return entry.state;
  }

  async #end(providerId: string, entry: Entry, end: SignInEnd): Promise<void> {
    if (this.#stopped || this.#entries.get(providerId) !== entry) return;
    const output = entry.run?.output() ?? '';
    entry.run = null;
    if (end.how === 'stopped') return;
    if (end.how === 'exit' && end.code === 0) {
      this.#set(entry, { phase: 'checking', question: null });
      let status: ProviderStatus | null = null;
      try {
        status = await this.#options.refresh(providerId);
      } catch (error) {
        this.#options.log.warn('sign-in: the tools could not be read again', { error });
      }
      if (this.#stopped || this.#entries.get(providerId) !== entry) return;
      if (status?.state === 'ready') {
        this.#entries.delete(providerId);
        this.#options.ended(providerId, true);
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

  answer(providerId: string, answer: string): void {
    const entry = this.#entries.get(providerId);
    if (entry?.run == null || entry.state.phase !== 'question') return;
    entry.run.answer(answer);
  }

  async cancel(providerId: string): Promise<void> {
    const entry = this.#entries.get(providerId);
    if (entry === undefined) return;
    this.#entries.delete(providerId);
    const run = entry.run;
    entry.run = null;
    // Said at once: stopping the program and everything it started can take a moment.
    if (!this.#stopped) this.#options.ended(providerId, false);
    if (run !== null) await run.stop();
  }

  /** Puts a failed sign-in away. */
  dismiss(providerId: string): void {
    const entry = this.#entries.get(providerId);
    if (entry === undefined || entry.state.phase !== 'failed') return;
    this.#entries.delete(providerId);
    if (!this.#stopped) this.#options.ended(providerId, false);
  }

  async openPage(providerId: string): Promise<void> {
    const url = this.#entries.get(providerId)?.state.url ?? null;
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
