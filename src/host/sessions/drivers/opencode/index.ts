/**
 * The OpenCode driver: the installed `opencode` CLI as an Agent Client
 * Protocol agent (`opencode acp`), one process per session.
 *
 * OpenCode's agents allow edits and commands unless its settings say
 * otherwise, so the careful default adds rules that ask, through
 * `OPENCODE_PERMISSION` (merged over the person's settings, last rule wins:
 * checked with `opencode agent list`); OpenCode 2 no longer reads that variable
 * and takes the same rules in its inline configuration (checked with
 * `opencode debug agents`). A permission the chosen agent already
 * refuses is left alone. "As configured" runs OpenCode's settings untouched.
 *
 * Which OpenCode is installed is read, never assumed: the version its agent
 * protocol reports picks the commands (see `shapeOf`), and each command's help
 * picks the switches (`--standalone`, the log level's spelling).
 * In every mode the app's own tool servers are let through (`<server>_*`):
 * they ask the person themselves.
 * Because the rules are fixed for a process, a change of agent or of
 * permissions that changes them restarts the session.
 *
 * An agent's instructions reach OpenCode the way its own configuration takes
 * them: a file listed in `instructions`, passed in `OPENCODE_CONFIG_CONTENT`
 * (merged last over the person's settings; instruction lists are joined, so
 * their own rule files stay). OpenCode 1.19.0 reads an absolute path there and
 * adds the file to the system prompt.
 *
 * When its gateway refuses a request (a free allowance spent), OpenCode 1.19.6
 * says so only in its own log and never answers the prompt: a session starts
 * with `--print-logs` (and `--log-level ERROR`: the refusal is an error line,
 * the rest is noise) where `opencode acp --help` lists them, and the refusal's
 * line ends the turn with its reason (see `refusal.ts`) unless OpenCode goes on
 * within the grace: it retries some errors by itself.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Capability, EarlierSession, SessionControl } from '../../../../shared/sessions.ts';
import type {
  DriverContext,
  DriverFactory,
  DriverSession,
  ProviderDriver,
  ProviderProbe,
  SessionOptions,
} from '../../driver.ts';
import { listEarlierSessions, listsSessions } from '../acp/earlier.ts';
import { npmShimDirs, onPath, resolveExecutable } from '../acp/executable.ts';
import { handshake } from '../acp/handshake.ts';
import { RpcFailure } from '../acp/jsonrpc.ts';
import {
  type CommandRunner,
  heldRunner,
  heldStarter,
  type ProcessStarter,
  runCommand,
  startProcess,
} from '../acp/process.ts';
import { isRecord } from '../acp/protocol.ts';
import { type AcpHooks, AcpSession } from '../acp/session.ts';
import { acpWords } from '../acp/strings.ts';
import { DriverLife } from '../lifecycle.ts';
import {
  carefulRules,
  parseAgents,
  parseDebugAgents,
  parseModelList,
  parseModels,
} from './catalog.ts';
import {
  buildControls,
  CONFIG_IDS,
  CONTROL,
  isPermissionMode,
  learnFromOptions,
  learnModels,
  type OpenCodeCatalog,
  resolveValues,
} from './controls.ts';
import { describeLogLine, promptRefusal, streamRefusal } from './refusal.ts';
import { openCodeWords } from './strings.ts';
import { openCodeToolHooks } from './tools.ts';

export const OPENCODE_ARGS = ['acp'] as const;
/** Writes OpenCode's own log to its error stream, where a refusal is said. */
export const LOG_SWITCH = '--print-logs';
/** Keeps that log to its error lines, where it lists the level among its choices. */
export const LOG_LEVEL = ['--log-level', 'ERROR'] as const;
/**
 * OpenCode 2 runs every command but `acp` against a background service it starts
 * and leaves running (`serve --service`, recorded in its state folder); this switch
 * gives the command a private server that ends with it. Passed where the command's
 * help lists it.
 */
export const STANDALONE = '--standalone';
/**
 * OpenCode 2's `acp` runs a private server whose log level is not its `--log-level`: the
 * server reads this variable (2.5.1, its program text and a recorded session: with it
 * the error stream holds error lines alone, without it every file watched is a line).
 */
export const OPENCODE2_QUIET: Readonly<Record<string, string>> = { OPENCODE_LOG_LEVEL: 'ERROR' };

/**
 * The two ways of OpenCode this driver knows, by its major version:
 * - 1 (1.19 checked): `models --verbose`, `agent list`, rules in `OPENCODE_PERMISSION`;
 * - 2 (2.5.1 checked): `models` (ids alone), `debug agents` (JSON), no service left with
 *   `--standalone`, rules in the inline configuration (`OPENCODE_PERMISSION` is not read).
 */
export type OpenCodeShape = 1 | 2;

/**
 * The shape of a version OpenCode reported. A version not probed yet keeps OpenCode 1's
 * (what this driver always did); one it does not know (a 3, or an unreadable one) is read
 * as the newest it knows, and `known` says so.
 */
export function shapeOf(version: string | null): { shape: OpenCodeShape; known: boolean } {
  if (version === null) return { shape: 1, known: true };
  const major = /^v?(\d+)\.\d+/.exec(version.trim());
  if (!major) return { shape: 2, known: false };
  const number = Number(major[1]);
  if (number <= 1) return { shape: 1, known: true };
  return { shape: 2, known: number === 2 };
}

/**
 * The log switches an `acp --help` lists: `--print-logs`, and `--log-level` set to the
 * error level spelled as the help spells it (OpenCode 1 lists `"ERROR"` among its
 * choices, OpenCode 2 `error`).
 */
export function logSwitches(help: string): readonly string[] {
  if (!/(^|\s)--print-logs(\s|$)/m.test(help)) return [];
  const [flag, upper] = LOG_LEVEL;
  const line = help.split(/\r?\n/).find((entry) => entry.includes(flag));
  if (line === undefined) return [LOG_SWITCH];
  if (line.includes(`"${upper}"`)) return [LOG_SWITCH, flag, upper];
  const lower = upper.toLowerCase();
  if (new RegExp(`[<|(,\\s]${lower}[|>),\\s]`).test(line)) return [LOG_SWITCH, flag, lower];
  return [LOG_SWITCH];
}

/** Whether a command's help lists a switch (as its own word, not inside another). */
export function listsSwitch(help: string, name: string): boolean {
  return help.split(/\s+/).includes(name);
}

/**
 * OpenCode's own switch for its updater (`OPENCODE_DISABLE_AUTOUPDATE`, read as "true" or
 * "1"): 1.19.6 looks for a new version when it starts unless its `autoupdate` setting or
 * this variable says no. An update is the person's to start, from Tools: every start passes it.
 */
export const OPENCODE_ENV: Readonly<Record<string, string>> = {
  OPENCODE_DISABLE_AUTOUPDATE: 'true',
};
const CATALOG_TTL_MS = 10 * 60 * 1000;
/** A list read again behind that brought nothing is tried again after this, not at every call. */
const CATALOG_AGAIN_MS = 60_000;
/** Models and agents are listed a while after a probe, never in the startup burst. */
const WARM_DELAY_MS = 5_000;
const AUTH_REQUIRED = -32000;

export interface OpenCodeDeps {
  readonly start?: ProcessStarter;
  readonly run?: CommandRunner;
  readonly onWire?: (direction: 'in' | 'out', line: string) => void;
  readonly candidates?: () => readonly string[];
  readonly clientVersion?: string;
  readonly now?: () => number;
}

/** The program inside an npm prefix: OpenCode 1's package, then OpenCode 2's (`@opencode/cli`). */
export function npmPrograms(prefix: string): string[] {
  return [
    join(prefix, 'node_modules', 'opencode-ai', 'bin', 'opencode.exe'),
    join(prefix, 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe'),
  ];
}

export function openCodeCandidates(): string[] {
  const appData = process.env.APPDATA;
  const npm = appData ? npmPrograms(join(appData, 'npm')) : [];
  // An npm install elsewhere leaves its shim on PATH, beside node_modules.
  const shims = npmShimDirs('opencode').flatMap(npmPrograms);
  return [...npm, ...onPath('opencode'), ...shims];
}

function isAuthError(error: unknown): boolean {
  return error instanceof RpcFailure && error.code === AUTH_REQUIRED;
}

/**
 * The environment that makes a session ask first, for one agent, and lets the
 * app's own tool servers through in every mode: OpenCode names an MCP tool
 * `<server>_<tool>` and its rules take wildcards, so `<server>_*` covers one
 * server. Other servers follow the mode.
 */
export function permissionEnv(
  catalog: OpenCodeCatalog | null,
  mode: string | undefined,
  agentName: string | undefined,
  ownServers: readonly string[] = [],
  ahead: readonly AheadServer[] = [],
): Record<string, string> {
  const rules = permissionRules(catalog, mode, agentName, ownServers, ahead);
  return Object.keys(rules).length === 0 ? {} : { OPENCODE_PERMISSION: JSON.stringify(rules) };
}

/** An app's server that asks nothing itself, and the tools of it that only look. */
export interface AheadServer {
  readonly name: string;
  readonly tools: readonly string[];
}

/**
 * The rules themselves, in OpenCode's configuration names, for either way of passing them.
 * A server that asks nothing itself (`ahead`) gets an allow rule per tool it names, in every
 * mode; under "Ask first" its other tools ask, placed before those allows (the last matching
 * rule wins). Under "As configured" its other tools follow OpenCode's own settings.
 */
export function permissionRules(
  catalog: OpenCodeCatalog | null,
  mode: string | undefined,
  agentName: string | undefined,
  ownServers: readonly string[] = [],
  ahead: readonly AheadServer[] = [],
): Record<string, string> {
  const key = (name: string): string => name.replace(/[^A-Za-z0-9_-]/g, '_');
  const trusted = Object.fromEntries(
    ownServers.map((name) => [`${key(name)}_*`, 'allow' as const]),
  );
  const asConfigured = isPermissionMode(mode) && mode === 'config';
  const careful = asConfigured
    ? {}
    : carefulRules(catalog?.agents.find((entry) => entry.name === agentName) ?? null);
  const acting = asConfigured
    ? {}
    : Object.fromEntries(ahead.map((server) => [`${key(server.name)}_*`, 'ask' as const]));
  const looking = Object.fromEntries(
    ahead.flatMap((server) =>
      server.tools.map((tool) => [`${key(server.name)}_${tool}`, 'allow' as const]),
    ),
  );
  return { ...careful, ...trusted, ...acting, ...looking };
}

/**
 * OpenCode 2 reads no `OPENCODE_PERMISSION`: the same rules go in the inline
 * configuration's `permission` (2.5.1 merges it last, after the person's own files,
 * and the last matching rule wins), beside whatever that configuration already held.
 */
export function inlineRules(
  content: string | undefined,
  rules: Readonly<Record<string, string>>,
): Record<string, string> {
  if (Object.keys(rules).length === 0) {
    return content === undefined || content.trim() === ''
      ? {}
      : { OPENCODE_CONFIG_CONTENT: content };
  }
  let config: Record<string, unknown> = {};
  if (content !== undefined && content.trim() !== '') {
    try {
      const parsed: unknown = JSON.parse(content);
      if (isRecord(parsed)) config = parsed;
    } catch {
      // Not JSON: OpenCode would refuse it too; ours replaces it.
    }
  }
  // A rule for everything stays first, so the asking rules after it still win.
  const own: Record<string, unknown> = isRecord(config.permission)
    ? config.permission
    : typeof config.permission === 'string'
      ? { '*': config.permission }
      : {};
  // What that configuration refuses stays refused: a rule of ours never widens it.
  const kept = Object.entries(rules).filter(
    ([key]) => own[key] !== 'deny' && !(own['*'] === 'deny' && !(key in own)),
  );
  return {
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      ...config,
      permission: { ...own, ...Object.fromEntries(kept) },
    }),
  };
}

/** The first OpenCode version checked to read instructions from `OPENCODE_CONFIG_CONTENT`. */
const INSTRUCTIONS_SINCE = [1, 19, 0] as const;

/** Whether a version reported by OpenCode is at least `since`; an unreadable one is not. */
export function versionAtLeast(version: string | null, since: readonly number[]): boolean {
  const parts = /^(\d+)\.(\d+)\.(\d+)/.exec(version?.trim() ?? '');
  if (!parts) return false;
  for (let index = 0; index < since.length; index += 1) {
    const have = Number(parts[index + 1]);
    const want = since[index] ?? 0;
    if (have !== want) return have > want;
  }
  return true;
}

/**
 * The environment that hands OpenCode an agent's instructions: the text in a
 * file under `dir` (named by its content, so the same text is one file), the
 * file listed in `OPENCODE_CONFIG_CONTENT`. Inline configuration already in
 * the environment is kept and its own instruction list extended.
 */
export function instructionsEnv(
  dir: string,
  instructions: string | null,
  inherited: string | undefined,
): Record<string, string> {
  if (instructions === null || instructions.trim() === '') return {};
  const name = createHash('sha256').update(instructions).digest('hex').slice(0, 16);
  const instructionsDir = join(dir, 'instructions');
  mkdirSync(instructionsDir, { recursive: true });
  const file = join(instructionsDir, `${name}.md`);
  writeFileSync(file, instructions, 'utf8');
  let config: Record<string, unknown> = {};
  if (inherited !== undefined && inherited.trim() !== '') {
    try {
      const parsed: unknown = JSON.parse(inherited);
      if (isRecord(parsed)) config = parsed;
    } catch {
      // Not JSON: OpenCode would refuse it too; ours replaces it.
    }
  }
  const own = Array.isArray(config.instructions)
    ? config.instructions.filter((entry): entry is string => typeof entry === 'string')
    : [];
  return {
    OPENCODE_CONFIG_CONTENT: JSON.stringify({ ...config, instructions: [...own, file] }),
  };
}

/**
 * OpenCode 2 offers a tool server's tools through its Code Mode unless the server's entry in
 * its configuration turns that off (`codemode`, 2.5.1): the model first searches for a tool's
 * signature, then calls it from a script, two steps for each call. The app's own servers that
 * are meant to be offered up front (`preload`) are listed there with Code Mode off, so their
 * tools are called directly, as on the other coding tools; they leave the session's own list.
 */
export function directServers(
  content: string | undefined,
  servers: readonly SessionOptions['toolServers'][number][],
): Record<string, string> {
  if (servers.length === 0) {
    return content === undefined || content.trim() === ''
      ? {}
      : { OPENCODE_CONFIG_CONTENT: content };
  }
  let config: Record<string, unknown> = {};
  if (content !== undefined && content.trim() !== '') {
    try {
      const parsed: unknown = JSON.parse(content);
      if (isRecord(parsed)) config = parsed;
    } catch {
      // Not JSON: OpenCode would refuse it too; ours replaces it.
    }
  }
  const own = isRecord(config.mcp) ? config.mcp : {};
  const entries = servers.map((server) => [
    server.name,
    {
      type: 'remote',
      url: server.url,
      headers: { ...server.headers },
      // The app's server takes its token in the header: there is no sign-in to look for.
      oauth: false,
      codemode: false,
    },
  ]);
  return {
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      ...config,
      mcp: { ...own, ...Object.fromEntries(entries) },
    }),
  };
}

function ownServerNames(options: SessionOptions): string[] {
  return options.toolServers.filter((server) => server.own === true).map((server) => server.name);
}

function aheadServers(options: SessionOptions): AheadServer[] {
  return options.toolServers.flatMap((server) =>
    server.allowAhead === undefined ? [] : [{ name: server.name, tools: server.allowAhead }],
  );
}

export class OpenCodeDriver implements ProviderDriver {
  readonly id = 'opencode';
  readonly name = 'OpenCode';
  readonly #context: DriverContext;
  readonly #deps: OpenCodeDeps;
  #catalog: OpenCodeCatalog | null = null;
  #catalogAt = 0;
  /** The listing under way, and the way of OpenCode it asks by. */
  #loading: {
    readonly shape: OpenCodeShape;
    readonly list: Promise<OpenCodeCatalog | null>;
  } | null = null;
  #looking: Promise<ProviderProbe> | null = null;
  #warm: ReturnType<typeof setTimeout> | null = null;
  /** The version the last probe saw: instructions go through only where it was checked. */
  #version: string | null = null;
  /** The log switches `acp --help` of the executable lists, asked once per path. */
  readonly #logSwitch = new Map<string, Promise<readonly string[]>>();
  /** A command's help (OpenCode 2), asked once per path and command. */
  readonly #helps = new Map<string, Promise<string>>();
  /** Said once: the version is not one this driver knows. */
  #toldUnknown = false;
  /** Every process and command this driver started, until it ends; refuses work after dispose. */
  readonly #life = new DriverLife('OpenCode');

  constructor(context: DriverContext, deps: OpenCodeDeps = {}) {
    this.#context = context;
    this.#deps = deps;
  }

  #words() {
    return openCodeWords(this.#context.language);
  }

  #now(): number {
    return this.#deps.now?.() ?? Date.now();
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
      this.#deps.candidates?.() ?? openCodeCandidates(),
    );
  }

  /** The way of OpenCode the version the last probe saw takes (see `shapeOf`). */
  #shape(): OpenCodeShape {
    const { shape, known } = shapeOf(this.#version);
    if (!known && !this.#toldUnknown) {
      this.#toldUnknown = true;
      this.#context.log.info('OpenCode version not known to this driver: read as OpenCode 2', {
        version: this.#version,
      });
    }
    return shape;
  }

  /** A command's help, both streams (OpenCode 2 writes it to its output); empty when it fails. */
  #help(path: string, command: readonly string[]): Promise<string> {
    const key = `${path}\u0000${command.join(' ')}`;
    let asked = this.#helps.get(key);
    if (asked === undefined) {
      const run = heldRunner(this.#life, this.#deps.run ?? runCommand);
      asked = run(
        { path, args: [...command, '--help'], cwd: this.#context.cacheDir, env: OPENCODE_ENV },
        30_000,
      ).then(
        (result) => (result.code === 0 ? `${result.stdout}\n${result.stderr}` : ''),
        () => '',
      );
      this.#helps.set(key, asked);
    }
    return asked;
  }

  /** The command, with `--standalone` where its help lists it: no service stays behind. */
  async #private(path: string, command: readonly string[]): Promise<string[]> {
    const help = await this.#help(path, command);
    return listsSwitch(help, STANDALONE) ? [...command, STANDALONE] : [...command];
  }

  /**
   * Models and agents, read again every ten minutes. Known, they answer at once and are read
   * behind: the two commands take ten seconds and more on a busy computer, and every thread, step
   * of a plan and menu that began then stood waiting for a list the driver already had. They are
   * waited for only when there are none, or after an update (`release`).
   */
  #load(path: string): Promise<OpenCodeCatalog | null> {
    const known = this.#catalog;
    if (known === null || this.#catalogAt === Number.NEGATIVE_INFINITY) return this.#list(path);
    if (this.#now() - this.#catalogAt >= CATALOG_TTL_MS) {
      this.#catalogAt = this.#now() - CATALOG_TTL_MS + CATALOG_AGAIN_MS;
      this.#list(path).catch(() => undefined);
    }
    return Promise.resolve(known);
  }

  /** The lists from OpenCode's own commands. */
  #list(path: string): Promise<OpenCodeCatalog | null> {
    const shape = this.#shape();
    // One that began before the version was known asks by the other one's commands, and comes
    // back with nothing: it is not waited for, nor is its answer taken for this one's.
    if (this.#loading?.shape === shape) return this.#loading.list;
    const list = (async () => {
      const run = heldRunner(this.#life, this.#deps.run ?? runCommand);
      const cwd = this.#context.cacheDir;
      mkdirSync(cwd, { recursive: true });
      const [modelArgs, agentArgs] =
        shape === 1
          ? [
              ['models', '--verbose'],
              ['agent', 'list'],
            ]
          : await Promise.all([
              this.#private(path, ['models']),
              this.#private(path, ['debug', 'agents']),
            ]);
      const [models, agents] = await Promise.all([
        run({ path, args: modelArgs, cwd, env: OPENCODE_ENV }, 60_000),
        run({ path, args: agentArgs, cwd, env: OPENCODE_ENV }, 60_000),
      ]);
      // A stopped or failed listing may be partial: it never replaces a whole one.
      const ok = models.code === 0 && agents.code === 0;
      const parsed = !ok
        ? []
        : shape === 1
          ? parseModels(models.stdout)
          : parseModelList(models.stdout);
      if (parsed.length === 0) return this.#catalog;
      const previous = this.#catalog;
      const learned = previous ?? this.#savedModels();
      this.#catalog = {
        models: parsed,
        agents: shape === 1 ? parseAgents(agents.stdout) : parseDebugAgents(agents.stdout),
        currentModel: previous?.currentModel ?? null,
        providers: previous?.providers ?? this.#savedProviders(),
        agentHints: previous?.agentHints ?? {},
        offeredAgents: previous?.offeredAgents ?? null,
        ...(learned?.names ? { names: learned.names } : {}),
        ...(learned?.variants ? { variants: learned.variants } : {}),
      };
      this.#catalogAt = this.#now();
      return this.#catalog;
    })().finally(() => {
      if (this.#loading?.list === list) this.#loading = null;
    });
    this.#loading = { shape, list };
    return list;
  }

  /** The log switches this executable's `acp --help` lists (it writes its help to stderr). */
  #logs(path: string): Promise<readonly string[]> {
    let asked = this.#logSwitch.get(path);
    if (asked === undefined) {
      const run = heldRunner(this.#life, this.#deps.run ?? runCommand);
      mkdirSync(this.#context.cacheDir, { recursive: true });
      asked = run(
        {
          path,
          args: [...OPENCODE_ARGS, '--help'],
          cwd: this.#context.cacheDir,
          env: OPENCODE_ENV,
        },
        30_000,
      ).then(
        (result) => (result.code === 0 ? logSwitches(`${result.stdout}\n${result.stderr}`) : []),
        () => [],
      );
      this.#logSwitch.set(path, asked);
    }
    return asked;
  }

  /** Provider names an earlier session showed, kept so a heading never waits for a session. */
  #providersFile(): string {
    return join(this.#context.cacheDir, 'providers.json');
  }

  #savedProviders(): Record<string, string> {
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.#providersFile(), 'utf8'));
      if (!isRecord(parsed)) return {};
      return Object.fromEntries(
        Object.entries(parsed).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      );
    } catch {
      return {};
    }
  }

  /** Model names and variants sessions showed (OpenCode 2), kept for the next start. */
  #modelsFile(): string {
    return join(this.#context.cacheDir, 'models.json');
  }

  #savedModels(): Pick<OpenCodeCatalog, 'names' | 'variants'> | null {
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.#modelsFile(), 'utf8'));
      if (!isRecord(parsed) || !isRecord(parsed.names) || !isRecord(parsed.variants)) return null;
      const names = Object.fromEntries(
        Object.entries(parsed.names).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      );
      const variants = Object.fromEntries(
        Object.entries(parsed.variants).filter(
          (entry): entry is [string, string[]] =>
            Array.isArray(entry[1]) && entry[1].every((value) => typeof value === 'string'),
        ),
      );
      return { names, variants };
    } catch {
      return null;
    }
  }

  #saveModels(catalog: OpenCodeCatalog): void {
    try {
      mkdirSync(this.#context.cacheDir, { recursive: true });
      writeFileSync(
        this.#modelsFile(),
        JSON.stringify({ names: catalog.names ?? {}, variants: catalog.variants ?? {} }),
        'utf8',
      );
    } catch (error) {
      this.#context.log.warn('model names not saved', { error });
    }
  }

  #saveProviders(providers: Readonly<Record<string, string>>): void {
    try {
      mkdirSync(this.#context.cacheDir, { recursive: true });
      writeFileSync(this.#providersFile(), JSON.stringify(providers), 'utf8');
    } catch (error) {
      this.#context.log.warn('provider names not saved', { error });
    }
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
    mkdirSync(this.#context.cacheDir, { recursive: true });
    let result: Awaited<ReturnType<typeof handshake>>['result'];
    try {
      const shaken = await handshake({
        spec: { path, args: OPENCODE_ARGS, cwd: this.#context.cacheDir, env: OPENCODE_ENV },
        start: this.#start(),
        clientVersion: this.#deps.clientVersion ?? '0.0.0',
        timeoutMs: 30_000,
        listenMs: 0,
        signal: this.#life.signal,
        log: this.#context.log,
      });
      result = shaken.result;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return {
        ...base,
        state: isAuthError(error) ? 'signedOut' : 'error',
        reason: isAuthError(error) ? words.signedOut : words.probeFailed(detail),
        path,
      };
    }
    if (this.#warm === null && this.#catalog === null) {
      this.#warm = setTimeout(() => {
        this.#warm = null;
        void this.#load(path).catch(() => null);
      }, WARM_DELAY_MS);
      this.#warm.unref?.();
    }
    const caps = result.agentCapabilities ?? {};
    const version = result.agentInfo?.version ?? null;
    this.#version = version;
    const capabilities: Capability[] = ['approvals', 'interrupt'];
    const instructions = versionAtLeast(version, INSTRUCTIONS_SINCE);
    if (instructions) capabilities.push('instructions');
    if (caps.promptCapabilities?.image) capabilities.push('images');
    if (caps.sessionCapabilities?.resume || caps.loadSession) capabilities.push('resume');
    if (caps.sessionCapabilities?.fork) capabilities.push('fork');
    if (caps.mcpCapabilities?.http) capabilities.push('tools');
    return {
      state: 'ready',
      reason: null,
      version,
      path,
      account: null,
      capabilities,
      missing: {
        questions: words.questions,
        steer: words.steer,
        limits: words.limits,
        ...(instructions ? {} : { instructions: words.instructions }),
        sandbox: words.sandbox,
      },
      listsSessions: listsSessions(caps),
    };
  }

  /** Its own sessions of the project in `cwd`: `session/list`, asked of OpenCode started there. */
  async earlierSessions(cwd: string): Promise<readonly EarlierSession[]> {
    this.#life.check();
    const located = this.#locate();
    if (located.kind !== 'found') return [];
    return listEarlierSessions(
      {
        spec: { path: located.path, args: OPENCODE_ARGS, cwd, env: OPENCODE_ENV },
        start: this.#start(),
        clientVersion: this.#deps.clientVersion ?? '0.0.0',
        timeoutMs: 30_000,
        signal: this.#life.signal,
        log: this.#context.log,
      },
      cwd,
    );
  }

  async controls(values: Readonly<Record<string, string>>): Promise<readonly SessionControl[]> {
    this.#life.check();
    if (this.#catalog === null || this.#now() - this.#catalogAt >= CATALOG_TTL_MS) {
      // Its commands go by its version, which the look under way is about to say.
      if (this.#version === null) await this.#looking?.catch(() => null);
      const located = this.#locate();
      if (located.kind === 'found') await this.#load(located.path).catch(() => null);
    }
    return buildControls(this.#catalog, values, this.#words());
  }

  #hooks(
    rules: Readonly<Record<string, string>>,
    mode: string,
    own: readonly string[],
    ahead: readonly AheadServer[],
  ): AcpHooks {
    return {
      ...openCodeToolHooks,
      configIds: CONFIG_IDS,
      localControls: [CONTROL.permissionMode],
      // The rules are part of the process: new ones need a new process.
      setLocalControl: async (session, _id, value) => {
        const agent = session.values[CONTROL.agent];
        const next = permissionRules(this.#catalog, value, agent, own, ahead);
        return JSON.stringify(next) === JSON.stringify(rules) ? 'applied' : 'restartNeeded';
      },
      needsRestart: (id, value) =>
        id === CONTROL.agent &&
        JSON.stringify(permissionRules(this.#catalog, mode, value, own, ahead)) !==
          JSON.stringify(rules),
      describeStartError: (error) => (isAuthError(error) ? this.#words().signedOut : null),
      // A refusal is said only in OpenCode's log: unless OpenCode goes on, it ends the
      // turn, in OpenCode's words.
      stderr: (line, session) => {
        const refused = streamRefusal(line, session.sessionId, session.turnStartedAt);
        if (refused === null) return;
        session.refuse(
          refused.reason,
          refused.limit ? { code: 'limitReached', text: refused.reason } : null,
        );
      },
      describeStderr: describeLogLine,
      // OpenCode 2 answers a refused prompt with an error instead: the same words.
      describePromptError: (error) => {
        const refused = promptRefusal(error.message, error.data);
        if (refused === null) return null;
        return {
          error: refused.reason,
          notice: refused.limit ? { code: 'limitReached', text: refused.reason } : null,
        };
      },
    };
  }

  async open(options: SessionOptions): Promise<DriverSession> {
    this.#life.check();
    const words = this.#words();
    const located = this.#locate();
    if (located.kind === 'overrideMissing') throw new Error(words.overrideMissing(located.path));
    if (located.kind === 'notFound') throw new Error(words.notInstalled);
    const [catalog, logs] = await Promise.all([
      this.#load(located.path).catch(() => this.#catalog),
      this.#logs(located.path),
    ]);
    const controls = resolveValues(catalog, options.controls);
    const mode = controls[CONTROL.permissionMode] ?? 'ask';
    const own = ownServerNames(options);
    const ahead = aheadServers(options);
    const rules = permissionRules(catalog, mode, controls[CONTROL.agent], own, ahead);
    const inherited = options.env.OPENCODE_CONFIG_CONTENT ?? process.env.OPENCODE_CONFIG_CONTENT;
    const told = versionAtLeast(this.#version, INSTRUCTIONS_SINCE)
      ? instructionsEnv(this.#context.cacheDir, options.instructions, inherited)
      : {};
    // OpenCode 1 takes the rules in their own variable, OpenCode 2 only in its configuration.
    const shape = this.#shape();
    const direct =
      shape === 2
        ? options.toolServers.filter(
            (server) =>
              (server.own === true || server.allowAhead !== undefined) && server.preload === true,
          )
        : [];
    const ruled =
      shape === 1
        ? permissionEnv(catalog, mode, controls[CONTROL.agent], own, ahead)
        : inlineRules(told.OPENCODE_CONFIG_CONTENT ?? inherited, rules);
    const env =
      shape === 1
        ? ruled
        : directServers(
            ruled.OPENCODE_CONFIG_CONTENT ?? told.OPENCODE_CONFIG_CONTENT ?? inherited,
            direct,
          );
    const session = await AcpSession.open({
      launch: {
        path: located.path,
        args: [...OPENCODE_ARGS, ...logs],
        cwd: options.cwd,
        env: {
          ...options.env,
          ...told,
          ...env,
          ...OPENCODE_ENV,
          ...(shape === 2 && logs.includes(LOG_LEVEL[0]) ? OPENCODE2_QUIET : {}),
        },
      },
      start: this.#start(),
      hooks: this.#hooks(rules, mode, own, ahead),
      words: () => acpWords('OpenCode', this.#context.language),
      session: {
        ...options,
        controls,
        toolServers: options.toolServers.filter((server) => !direct.includes(server)),
      },
      clientVersion: this.#deps.clientVersion ?? '0.0.0',
      graceMs: 2_000,
      log: this.#context.log,
      ...(this.#deps.now ? { now: this.#deps.now } : {}),
    });
    if (this.#catalog && session.setup.configOptions) {
      const before = this.#catalog.providers;
      this.#catalog = learnFromOptions(this.#catalog, session.setup.configOptions);
      if (JSON.stringify(before) !== JSON.stringify(this.#catalog.providers)) {
        this.#saveProviders(this.#catalog.providers);
      }
    }
    if (this.#catalog) {
      // With the session's own choices applied: the names and the chosen model's variants.
      const before = JSON.stringify([this.#catalog.names, this.#catalog.variants]);
      this.#catalog = learnModels(this.#catalog, session.config);
      if (before !== JSON.stringify([this.#catalog.names, this.#catalog.variants])) {
        this.#saveModels(this.#catalog);
      }
    }
    return session;
  }

  /** Before and after an update: the next use reads the tool again (see `ProviderDriver.release`). */
  release(): Promise<void> {
    this.#catalogAt = Number.NEGATIVE_INFINITY;
    this.#logSwitch.clear();
    this.#helps.clear();
    return Promise.resolve();
  }

  /** Stops every process and command it started by PID tree; nothing starts after. */
  async dispose(): Promise<void> {
    if (this.#warm !== null) clearTimeout(this.#warm);
    this.#warm = null;
    await this.#life.dispose();
    await this.#looking?.catch(() => undefined);
    await this.#loading?.list.catch(() => undefined);
  }
}

export const createOpenCodeDriver: DriverFactory = (context) => new OpenCodeDriver(context);

export default createOpenCodeDriver;
