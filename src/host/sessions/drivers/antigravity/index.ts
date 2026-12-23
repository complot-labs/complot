/**
 * The Antigravity driver: the installed `agy` CLI in print mode, reading one
 * message per line and writing one event per line (`stream-json`), one
 * process for many turns. Every spawn, including the short list commands,
 * carries `AGY_CLI_DISABLE_AUTO_UPDATE=true`.
 *
 * What it can do is read from `agy --help` (modes, efforts, stream format,
 * `--conversation`) and its models from `agy models`, never assumed. It
 * cannot ask for approval when driven this way: see `session.ts` for how its
 * refusals are shown.
 */

import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Capability, ProviderLimits, SessionControl } from '../../../../shared/sessions.ts';
import type {
  DriverContext,
  DriverFactory,
  DriverSession,
  HomeAccount,
  ProviderDriver,
  ProviderProbe,
  SessionOptions,
} from '../../driver.ts';
import { onPath, resolveExecutable } from '../acp/executable.ts';
import {
  type CommandRunner,
  heldRunner,
  heldStarter,
  type ProcessStarter,
  runCommand,
  startProcess,
} from '../acp/process.ts';
import { acpWords } from '../acp/strings.ts';
import { DriverLife } from '../lifecycle.ts';
import { type AgyFeatures, type AgyModel, loginStatus, parseHelp, parseModels } from './catalog.ts';
import { type AgyCatalog, buildControls, launchArgs, modelId, resolveValues } from './controls.ts';
import { AgyUsage } from './limits.ts';
import { AGY_ENV, type AgyControlSource, AgySession } from './session.ts';
import { agyWords } from './strings.ts';

const MODELS_TTL_MS = 10 * 60 * 1000;
const MODELS_FILE = 'models.txt';
/** The model list is read a while after a probe, never in the startup burst. */
const WARM_DELAY_MS = 5_000;

export interface AgyDeps {
  readonly start?: ProcessStarter;
  readonly run?: CommandRunner;
  readonly onWire?: (direction: 'in' | 'out', line: string) => void;
  readonly candidates?: () => readonly string[];
  readonly now?: () => number;
  readonly initTimeoutMs?: number;
}

export function agyCandidates(): string[] {
  const local = process.env.LOCALAPPDATA;
  return [...(local ? [join(local, 'agy', 'bin', 'agy.exe')] : []), ...onPath('agy')];
}

function firstVersion(text: string): string | null {
  return /\d+\.\d+(\.\d+)*/.exec(text)?.[0] ?? null;
}

/** Its help could not be read: said in the person's language where the check reports it. */
class HelpFailed extends Error {
  constructor(
    readonly timedOut: boolean,
    readonly code: number | null,
  ) {
    super(timedOut ? 'timed out' : `exit code ${code ?? 'none'}`);
  }
}

export class AgyDriver implements ProviderDriver {
  readonly id = 'antigravity';
  readonly name = 'Antigravity';
  readonly #context: DriverContext;
  readonly #deps: AgyDeps;
  #features: AgyFeatures | null = null;
  #featuresFor: string | null = null;
  #models: AgyModel[] | null = null;
  #modelsAt = 0;
  #loading: Promise<AgyModel[] | null> | null = null;
  #looking: Promise<ProviderProbe> | null = null;
  #warm: ReturnType<typeof setTimeout> | null = null;
  /** Every process and command this driver started, until it ends; refuses work after dispose. */
  readonly #life = new DriverLife('Antigravity');
  readonly #unavailable: Record<string, string> = {};
  /** Its plan usage, through its own `usage` command (limits.ts). */
  readonly #usage = this.#usageReader();
  /** Each added account's, by its environment: one account's answer is never another's. */
  readonly #homeUsage = new Map<string, AgyUsage>();

  constructor(context: DriverContext, deps: AgyDeps = {}) {
    this.#context = context;
    this.#deps = deps;
  }

  #words() {
    return agyWords(this.#context.language);
  }

  #usageReader(env?: Readonly<Record<string, string>>): AgyUsage {
    return new AgyUsage({
      run: () => this.#run(),
      words: () => this.#words(),
      now: () => this.#now(),
      cwd: () => {
        mkdirSync(this.#context.cacheDir, { recursive: true });
        return this.#context.cacheDir;
      },
      ...(env === undefined ? {} : { env }),
    });
  }

  #now(): number {
    return this.#deps.now?.() ?? Date.now();
  }

  #run(): CommandRunner {
    return heldRunner(this.#life, this.#deps.run ?? runCommand);
  }

  #start(): ProcessStarter {
    return heldStarter(
      this.#life,
      this.#deps.start ??
        ((spec) =>
          startProcess(spec, {
            log: this.#context.log,
            ...(this.#deps.onWire ? { onWire: this.#deps.onWire } : {}),
          })),
    );
  }

  #locate() {
    return resolveExecutable(
      this.#context.executableOverride,
      this.#deps.candidates?.() ?? agyCandidates(),
    );
  }

  /** One short command; `env`: an added account's, none for the person's own. */
  #command(path: string, args: readonly string[], env: Readonly<Record<string, string>> = {}) {
    mkdirSync(this.#context.cacheDir, { recursive: true });
    return this.#run()(
      { path, args, cwd: this.#context.cacheDir, env: { ...env, ...AGY_ENV } },
      60_000,
    );
  }

  /** The flags this version takes, from its own help. */
  async #learn(path: string): Promise<AgyFeatures> {
    if (this.#features && this.#featuresFor === path) return this.#features;
    const [version, help] = await Promise.all([
      this.#command(path, ['--version']),
      this.#command(path, ['--help']),
    ]);
    const text = `${help.stdout}\n${help.stderr}`;
    // A stopped or failed help may be partial: it is never taken as the flag list.
    if (help.code !== 0 || text.trim() === '') {
      throw new HelpFailed(help.timedOut, help.code ?? null);
    }
    this.#features = parseHelp(text, firstVersion(`${version.stdout}\n${version.stderr}`));
    this.#featuresFor = path;
    return this.#features;
  }

  /** Models from `agy models` (slow: it asks the service), kept in memory and on disk. */
  #loadModels(path: string): Promise<AgyModel[] | null> {
    if (this.#models && this.#now() - this.#modelsAt < MODELS_TTL_MS) {
      return Promise.resolve(this.#models);
    }
    const file = join(this.#context.cacheDir, MODELS_FILE);
    if (!this.#models) {
      try {
        const saved = parseModels(readFileSync(file, 'utf8'));
        if (saved.length > 0) {
          this.#models = saved;
          this.#modelsAt = statSync(file).mtimeMs;
        }
      } catch {
        // Nothing saved yet.
      }
    }
    this.#loading ??= (async () => {
      const result = await this.#command(path, ['models']);
      // A stopped or failed listing may be partial: it never replaces a whole one.
      const models = result.code === 0 ? parseModels(result.stdout) : [];
      if (models.length > 0) {
        this.#models = models;
        this.#modelsAt = this.#now();
        try {
          writeFileSync(file, result.stdout);
        } catch {
          // A cache that cannot be written only costs a slower start.
        }
      } else if (result.stderr.trim() !== '') {
        this.#context.log.warn('antigravity: models listed none', { code: result.code });
      }
      return this.#models;
    })().finally(() => {
      this.#loading = null;
    });
    // A saved list answers now; the fresh one replaces it when it arrives.
    return this.#models ? Promise.resolve(this.#models) : this.#loading;
  }

  #catalog(): AgyCatalog | null {
    if (!this.#features) return null;
    return { features: this.#features, models: this.#models ?? [], unavailable: this.#unavailable };
  }

  where(): string | null {
    const located = this.#locate();
    return located.kind === 'found' ? located.path : null;
  }

  async probe(): Promise<ProviderProbe> {
    this.#life.check();
    this.#looking ??= this.#probe().finally(() => {
      this.#looking = null;
    });
    return this.#looking;
  }

  async #probe(): Promise<ProviderProbe> {
    const words = this.#words();
    this.#usage.forget();
    for (const usage of this.#homeUsage.values()) usage.forget();
    const base = { version: null, account: null, capabilities: [], missing: {} };
    const located = this.#locate();
    if (located.kind === 'overrideMissing') {
      return {
        ...base,
        state: 'notInstalled',
        reason: words.overrideMissing(located.path),
        path: null,
      };
    }
    if (located.kind === 'notFound') {
      return { ...base, state: 'notInstalled', reason: words.notInstalled, path: null };
    }
    const path = located.path;
    let features: AgyFeatures;
    try {
      this.#features = null;
      features = await this.#learn(path);
    } catch (error) {
      const reason =
        error instanceof HelpFailed
          ? error.timedOut
            ? words.probeTimedOut
            : words.probeExit(error.code)
          : words.probeFailed(error instanceof Error ? error.message : String(error));
      return { ...base, state: 'error', reason, path };
    }
    if (!features.streamJson) {
      return {
        ...base,
        version: features.version,
        state: 'unsupported',
        reason: words.unsupported,
        path,
      };
    }
    // Who is signed in, as the tool says it (`agy login --status`); no stored sign-in is read.
    const login = features.login
      ? await this.#command(path, ['login', '--status'])
          .then((result) => loginStatus(result.code, `${result.stdout}\n${result.stderr}`))
          .catch(() => null)
      : null;
    if (login?.signedIn === false) {
      return {
        ...base,
        version: features.version,
        state: 'signedOut',
        reason: words.signedOut,
        path,
      };
    }
    // Warm the slow model list for the first controls request, once startup is over.
    if (this.#warm === null && this.#models === null) {
      this.#warm = setTimeout(() => {
        this.#warm = null;
        void this.#loadModels(path).catch(() => null);
      }, WARM_DELAY_MS);
      this.#warm.unref?.();
    }
    const capabilities: Capability[] = ['interrupt'];
    const missing: Record<string, string> = {
      approvals: words.approvals,
      questions: words.questions,
      steer: words.steer,
      images: words.images,
      fork: words.fork,
      ...(features.usage ? {} : { limits: words.limitsOldVersion }),
      instructions: words.instructions,
      tools: words.tools,
    };
    if (features.conversation) capabilities.push('resume');
    if (features.usage) capabilities.push('limits');
    return {
      state: 'ready',
      reason: null,
      version: features.version,
      path,
      account: login?.label != null ? { label: login.label, plan: null } : null,
      capabilities,
      missing,
    };
  }

  /** Its plan usage, read with its own command; never a turn. */
  async limits(): Promise<ProviderLimits | null> {
    this.#life.check();
    const located = this.#locate();
    return located.kind === 'found' ? this.#usage.read(located.path) : null;
  }

  /**
   * Who is signed in to an added account: `agy login --status` in that account's environment
   * (`env`), as the probe asks it for the person's own. Exit 0 with "Signed in as …", 1 with
   * "Error: not signed in…" (1.5.31, read with both of an added account's variables).
   */
  async homeAccount(env: Readonly<Record<string, string>>): Promise<HomeAccount> {
    this.#life.check();
    const words = this.#words();
    const located = this.#locate();
    if (located.kind !== 'found') {
      return { state: 'error', reason: words.notInstalled, account: null };
    }
    try {
      const result = await this.#command(located.path, ['login', '--status'], env);
      if (result.timedOut) return { state: 'error', reason: words.probeTimedOut, account: null };
      const login = loginStatus(result.code, `${result.stdout}\n${result.stderr}`);
      if (login === null) {
        return { state: 'error', reason: words.probeExit(result.code ?? null), account: null };
      }
      return login.signedIn
        ? { state: 'ready', reason: null, account: { label: login.label, plan: null } }
        : { state: 'signedOut', reason: words.signedOut, account: null };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return { state: 'error', reason: words.probeFailed(detail), account: null };
    }
  }

  /** An added account's usage: `agy usage --json` in its environment, never another's figure. */
  async homeLimits(env: Readonly<Record<string, string>>): Promise<ProviderLimits | null> {
    this.#life.check();
    const located = this.#locate();
    if (located.kind !== 'found') return null;
    const key = JSON.stringify(Object.entries(env).sort(([a], [b]) => a.localeCompare(b)));
    let usage = this.#homeUsage.get(key);
    if (usage === undefined) {
      usage = this.#usageReader(env);
      this.#homeUsage.set(key, usage);
    }
    return usage.read(located.path);
  }

  async #ready(path: string): Promise<AgyCatalog | null> {
    await this.#learn(path).catch(() => null);
    await this.#loadModels(path).catch(() => null);
    return this.#catalog();
  }

  async controls(values: Readonly<Record<string, string>>): Promise<readonly SessionControl[]> {
    this.#life.check();
    const located = this.#locate();
    const catalog = located.kind === 'found' ? await this.#ready(located.path) : null;
    return buildControls(catalog, values, this.#words());
  }

  #source(): AgyControlSource {
    const generic = acpWords('Antigravity', this.#context.language);
    return {
      resolve: (values) => resolveValues(this.#catalog(), values),
      args: (resolved) => launchArgs(this.#catalog(), resolved),
      model: (resolved) => modelId(this.#catalog(), resolved),
      check: (id, value, current) => {
        const control = buildControls(this.#catalog(), current, this.#words()).find(
          (entry) => entry.id === id,
        );
        if (!control) return generic.unknownControl(id);
        const option = control.options.find((entry) => entry.id === value);
        if (!option || option.unavailable) return generic.unknownOption(control.label, value);
        return null;
      },
      refusedMode: (mode, text) => {
        this.#unavailable[mode] = text;
      },
    };
  }

  async open(options: SessionOptions): Promise<DriverSession> {
    this.#life.check();
    const words = this.#words();
    const located = this.#locate();
    if (located.kind === 'overrideMissing') throw new Error(words.overrideMissing(located.path));
    if (located.kind === 'notFound') throw new Error(words.notInstalled);
    const features = await this.#learn(located.path);
    if (!features.streamJson) throw new Error(words.unsupported);
    if (options.fork) throw new Error(words.fork);
    await this.#loadModels(located.path).catch(() => null);
    const extraArgs = features.addDir
      ? options.additionalDirectories.flatMap((dir) => ['--add-dir', dir])
      : [];
    const session = new AgySession({
      path: located.path,
      options,
      extraArgs,
      controls: this.#source(),
      start: this.#start(),
      words: acpWords('Antigravity', this.#context.language),
      agyWords: words,
      now: () => this.#now(),
      initTimeoutMs: this.#deps.initTimeoutMs ?? 90_000,
      graceMs: 2_000,
    });
    await session.start();
    return session;
  }

  /** Before and after an update: the next use reads the tool again (see `ProviderDriver.release`). */
  release(): Promise<void> {
    this.#modelsAt = Number.NEGATIVE_INFINITY;
    return Promise.resolve();
  }

  /** Stops every process and command it started by PID tree; nothing starts after. */
  async dispose(): Promise<void> {
    if (this.#warm !== null) clearTimeout(this.#warm);
    this.#warm = null;
    await this.#life.dispose();
    await this.#looking?.catch(() => undefined);
    await this.#loading?.catch(() => undefined);
  }
}

export const createAgyDriver: DriverFactory = (context) => new AgyDriver(context);

export default createAgyDriver;
