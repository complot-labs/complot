import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ProviderStatus } from '../../shared/sessions';
import { TOOL_UPDATE_HOSTS } from '../../shared/toolUpdates';
import { feedUrl } from './feeds';
import {
  commandLine,
  GROK_INSTALL_LINE,
  launchAt,
  launchLine,
  moveLaunch,
  npmInstall,
  type PlanContext,
  planFor,
  quoted,
  typedCommand,
} from './plans';

const HOME = join('C:', 'Users', 'someone');
const APPDATA = join(HOME, 'AppData', 'Roaming');
const LOCAL = join(HOME, 'AppData', 'Local');
const NPM = join(APPDATA, 'npm');

function provider(
  id: string,
  path: string | null,
  version: string | null = '1.0.0',
): ProviderStatus {
  return {
    id,
    name: id,
    state: 'ready',
    reason: null,
    version,
    path,
    account: null,
    capabilities: [],
    missing: {},
  };
}

function context(files: readonly string[] = []): PlanContext {
  const known = new Set(files.map((file) => file.toLowerCase()));
  return {
    env: { USERPROFILE: HOME, APPDATA, LOCALAPPDATA: LOCAL, PATH: NPM },
    exists: (path) => known.has(path.toLowerCase()),
  };
}

describe('how a tool is checked and updated', () => {
  it('reads the npm package and its prefix from the path', () => {
    expect(
      npmInstall(
        join(
          NPM,
          'node_modules',
          '@openai',
          'codex',
          'node_modules',
          '@openai',
          'codex-win32-x64',
          'vendor',
          'codex.exe',
        ),
      ),
    ).toEqual({ prefix: NPM, name: '@openai/codex' });
    expect(npmInstall(join(NPM, 'node_modules', 'opencode-ai', 'bin', 'opencode.exe'))).toEqual({
      prefix: NPM,
      name: 'opencode-ai',
    });
    expect(npmInstall(join(HOME, '.local', 'bin', 'claude.exe'))).toBeNull();
  });

  it('runs each tool’s own update command for its own kind of install', () => {
    const claude = planFor(
      provider('claude', join(HOME, '.local', 'bin', 'claude.exe')),
      context(),
    );
    expect(claude?.install).toBe('native');
    expect(claude?.command).toBe(`& ${quoted(join(HOME, '.local', 'bin', 'claude.exe'))} update`);
    expect(claude?.feed).toEqual({
      kind: 'text',
      url: 'https://downloads.claude.ai/claude-code-releases/latest',
    });

    const codexExe = join(NPM, 'node_modules', '@openai', 'codex', 'vendor', 'codex.exe');
    const codex = planFor(provider('codex', codexExe), context([join(NPM, 'codex.cmd')]));
    expect(codex).toMatchObject({
      install: 'npm',
      feed: { kind: 'npm', package: '@openai/codex' },
      launch: { file: 'npm.cmd', args: ['install', '-g', '--prefix', NPM, '@openai/codex@latest'] },
      command: commandLine({
        file: 'npm.cmd',
        args: ['install', '-g', '--prefix', NPM, '@openai/codex@latest'],
      }),
      folder: NPM,
    });

    const opencodeExe = join(NPM, 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe');
    expect(planFor(provider('opencode', opencodeExe), context())?.command).toBe(
      commandLine({
        file: 'npm.cmd',
        args: ['install', '-g', '--prefix', NPM, '@opencode/cli@latest'],
      }),
    );

    const agy = join(LOCAL, 'agy', 'bin', 'agy.exe');
    expect(planFor(provider('antigravity', agy), context())?.command).toBe(
      `& ${quoted(agy)} update`,
    );

    const cursorRoot = join(LOCAL, 'cursor-agent');
    const node = join(cursorRoot, 'versions', '2026.09.02-c22c1a3', 'node.exe');
    const cursor = planFor(provider('cursor', node), context([join(cursorRoot, 'agent.cmd')]));
    expect(cursor?.command).toBe(`& ${quoted(join(cursorRoot, 'agent.cmd'))} update`);
    expect(cursor?.feed).toEqual({ kind: 'script', url: 'https://cursor.com/install?win32=true' });
    // The app does the maker's steps itself; `agent update` stays the command a person types.
    expect(cursor?.launch).toEqual({
      file: join(cursorRoot, 'agent.cmd'),
      args: ['update'],
      unpack: {
        kind: 'cursor',
        script: 'https://cursor.com/install?win32=true',
        root: cursorRoot,
        arch: 'x64',
      },
    });
    const arm = planFor(provider('cursor', node), {
      ...context([join(cursorRoot, 'agent.cmd')]),
      env: { LOCALAPPDATA: LOCAL, PROCESSOR_ARCHITECTURE: 'ARM64' },
    });
    expect(arm?.launch?.unpack?.arch).toBe('arm64');
  });

  it('updates every npm install with npm into its own prefix, never with the tool’s own command', () => {
    // `codex update` runs `npm install -g @openai/codex` and `opencode upgrade` runs
    // `npm install -g opencode-ai@<version>`, both without a prefix (read from their programs,
    // 2026-12-14; OpenCode's was seen installing into npm's default prefix from another one).
    const other = join('D:', 'tools', 'npm');
    for (const prefix of [NPM, other]) {
      const installs: [string, string, string, string[]][] = [
        [
          'claude',
          join(prefix, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'),
          '@anthropic-ai/claude-code',
          [],
        ],
        [
          'codex',
          join(prefix, 'node_modules', '@openai', 'codex', 'vendor', 'codex.exe'),
          '@openai/codex',
          [join(prefix, 'codex.cmd')],
        ],
        [
          'opencode',
          join(prefix, 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe'),
          '@opencode/cli',
          [],
        ],
      ];
      for (const [id, path, name, files] of installs) {
        const plan = planFor(provider(id, path), {
          ...context(files),
          env: { ...context().env, PATH: prefix },
        });
        expect(plan?.install, `${id} in ${prefix}`).toBe('npm');
        expect(plan?.launch, `${id} in ${prefix}`).toEqual({
          file: 'npm.cmd',
          args: ['install', '-g', '--prefix', prefix, `${name}@latest`],
        });
        expect(plan?.folder).toBe(prefix);
        expect(plan?.launch?.args).not.toContain('update');
        expect(plan?.launch?.args).not.toContain('upgrade');
      }
    }
  });

  it('updates Grok 1 as its install does, never to the unified build', () => {
    const grok = join(HOME, '.grok', 'bin', 'grok.exe');
    const npmFiles = [
      join(NPM, 'grok.cmd'),
      join(NPM, 'node_modules', '@xai-official', 'grok', 'package.json'),
    ];
    // From npm: npm itself, into the prefix the package sits in (its README: "npm i -g
    // @xai-official/grok@latest"), read from the npm registry.
    expect(planFor(provider('grok', grok, '1.0.112'), context(npmFiles))).toEqual({
      install: 'npm',
      feed: { kind: 'npm', package: '@xai-official/grok' },
      launch: {
        file: 'npm.cmd',
        args: ['install', '-g', '--prefix', NPM, '@xai-official/grok@latest'],
      },
      command: `npm.cmd install -g --prefix ${quoted(NPM)} @xai-official/grok@latest`,
      folder: NPM,
    });
    // From the maker's own installer: its own `grok update`.
    expect(planFor(provider('grok', grok, '1.0.112'), context())).toEqual({
      install: 'native',
      feed: { kind: 'npm', package: '@xai-official/grok' },
      launch: { file: grok, args: ['update'] },
      command: `& ${quoted(grok)} update`,
      folder: join(HOME, '.grok', 'bin'),
    });
    // Its install script and the tool read `GROK_HOME` before `~/.grok` (bin/postinstall.js of
    // @xai-official/grok 1.0.112, read 2026-12-14).
    const moved = join('D:', 'tools', 'grok-home');
    const movedGrok = join(moved, 'bin', 'grok.exe');
    const withHome: PlanContext = { ...context(), env: { ...context().env, GROK_HOME: moved } };
    expect(planFor(provider('grok', movedGrok), withHome)?.folder).toBe(join(moved, 'bin'));
    // Anywhere else (a package manager of the system, a copy): told only.
    const elsewhere = planFor(provider('grok', join('D:', 'bin', 'grok.exe')), context());
    expect(elsewhere).toMatchObject({ install: 'other', launch: null, command: null });
    // Nothing of a Grok 1 plan reads or names the unified build.
    for (const files of [npmFiles, []]) {
      expect(
        JSON.stringify(planFor(provider('grok', grok, '1.0.112'), context(files))),
      ).not.toMatch(/x\.ai|unified/);
    }
  });

  it('updates Grok 2 within the unified build by putting the maker’s build in its program’s place', () => {
    // Reached by the person's own `grok update --channel unified` (docs.grok.com/build/whats-new).
    const grok = join(HOME, '.grok', 'bin', 'grok.exe');
    const npmFiles = [
      join(NPM, 'grok.cmd'),
      join(NPM, 'node_modules', '@xai-official', 'grok', 'package.json'),
    ];
    for (const [files, install] of [
      [npmFiles, 'npm'],
      [[], 'native'],
    ] as const) {
      expect(planFor(provider('grok', grok, '2.0.21'), context(files))).toEqual({
        install,
        feed: { kind: 'text', url: 'https://x.ai/cli/unified/latest-windows' },
        launch: {
          file: grok,
          args: ['update'],
          unpack: { kind: 'grok', base: 'https://x.ai/cli/unified', exe: grok, arch: 'x64' },
        },
        command: GROK_INSTALL_LINE,
        folder: join(HOME, '.grok', 'bin'),
      });
    }
    // Anywhere else: told only, from its own feed (npm's `latest` is 1.0.x).
    const elsewhere = planFor(provider('grok', join(NPM, 'grok.cmd'), '2.0.21'), context(npmFiles));
    expect(elsewhere).toMatchObject({
      install: 'other',
      feed: { kind: 'text', url: 'https://x.ai/cli/unified/latest-windows' },
      launch: null,
      command: null,
    });
  });

  it('writes the update command as a person types it', () => {
    expect(typedCommand('npm.cmd install -g @xai-official/grok@latest')).toBe(
      'npm install -g @xai-official/grok@latest',
    );
    const own = `& ${quoted('C:/Users/ada/.local/bin/claude.exe')} update`;
    expect(typedCommand(own)).toBe(own);
  });

  it('installs into the prefix the package is in, when it is not npm’s own', () => {
    const prefix = join('D:', 'tools', 'npm');
    const exe = join(prefix, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
    const plan = planFor(provider('claude', exe), context());
    expect(plan?.command).toBe(
      `npm.cmd install -g --prefix ${quoted(prefix)} @anthropic-ai/claude-code@latest`,
    );
    // The program gets the path as one argument, as it is.
    expect(plan?.launch).toEqual({
      file: 'npm.cmd',
      args: ['install', '-g', '--prefix', prefix, '@anthropic-ai/claude-code@latest'],
    });
    expect(plan?.folder).toBe(prefix);
  });

  it('starts the same program it shows, with the same arguments', () => {
    const cases: [string, string, string[]][] = [
      ['claude', join(HOME, '.local', 'bin', 'claude.exe'), []],
      ['opencode', join(NPM, 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe'), []],
      ['antigravity', join(LOCAL, 'agy', 'bin', 'agy.exe'), []],
    ];
    for (const [id, path, files] of cases) {
      const plan = planFor(provider(id, path), context(files));
      expect(plan?.launch, id).not.toBeNull();
      if (plan?.launch) expect(plan.command, id).toBe(commandLine(plan.launch));
    }
    expect(commandLine({ file: 'C:/a b/it.exe', args: ['update', 'two words'] })).toBe(
      "& 'C:/a b/it.exe' update 'two words'",
    );
  });

  it('checks an install it cannot update, and offers no command for it', () => {
    const elsewhere = planFor(
      provider('claude', join('C:', 'Program Files', 'Claude', 'claude.exe')),
      context(),
    );
    expect(elsewhere).toMatchObject({
      install: 'other',
      feed: { kind: 'text', url: 'https://downloads.claude.ai/claude-code-releases/latest' },
      launch: null,
      command: null,
      folder: null,
    });
    const scoop = join(HOME, 'scoop', 'apps', 'opencode', 'current', 'opencode.exe');
    expect(planFor(provider('opencode', scoop), context())?.command).toBeNull();
  });

  it('checks nothing without a version or a path, or for a tool it does not know', () => {
    expect(planFor(provider('claude', null), context())).toBeNull();
    expect(
      planFor(provider('claude', join(HOME, '.local', 'bin', 'claude.exe'), null), context()),
    ).toBeNull();
    expect(planFor(provider('demo', join(HOME, 'demo.exe')), context())).toBeNull();
  });

  it('reads only the hosts it names', () => {
    const paths: [string, string, string[], string?][] = [
      ['claude', join(HOME, '.local', 'bin', 'claude.exe'), []],
      [
        'codex',
        join(NPM, 'node_modules', '@openai', 'codex', 'vendor', 'codex.exe'),
        [join(NPM, 'codex.cmd')],
      ],
      ['grok', join(HOME, '.grok', 'bin', 'grok.exe'), []],
      ['grok', join(HOME, '.grok', 'bin', 'grok.exe'), [], '2.0.21'],
      ['opencode', join(NPM, 'node_modules', 'opencode-ai', 'bin', 'opencode.exe'), []],
      ['antigravity', join(LOCAL, 'agy', 'bin', 'agy.exe'), []],
      [
        'cursor',
        join(LOCAL, 'cursor-agent', 'versions', '2026.09.02-c22c1a3', 'node.exe'),
        [join(LOCAL, 'cursor-agent', 'agent.cmd')],
      ],
    ];
    const hosts = new Set<string>();
    for (const [id, path, files, version] of paths) {
      const plan = planFor(provider(id, path, version), context(files));
      expect(plan, id).not.toBeNull();
      if (plan !== null) hosts.add(new URL(feedUrl(plan.feed)).host);
    }
    expect([...hosts].sort()).toEqual([...TOOL_UPDATE_HOSTS].sort());
  });
});

describe('OpenCode 1 to OpenCode 2', () => {
  const oldExe = join(NPM, 'node_modules', 'opencode-ai', 'bin', 'opencode.exe');
  const newExe = join(NPM, 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe');

  it('moves an npm install to OpenCode 2’s package in its own prefix, the old one out first', () => {
    const plan = planFor(provider('opencode', oldExe, '1.19.6'), context());
    // Its newer versions are OpenCode 2's package: read there, and its Update is the move.
    expect(plan?.feed).toEqual({ kind: 'npm', package: '@opencode/cli' });
    expect(plan?.move).toEqual({ prefix: NPM, from: 'opencode-ai', to: '@opencode/cli' });
    expect(plan?.launch?.steps?.install.args).toEqual([
      'install',
      '-g',
      '--prefix',
      NPM,
      '@opencode/cli@latest',
    ]);
    if (plan === null) throw new Error('no plan');
    // At the version the check read.
    const launch = launchAt(plan, '2.5.1', '1.19.6');
    if (launch === null) throw new Error('no launch');
    expect(launch).toEqual(
      moveLaunch({ prefix: NPM, from: 'opencode-ai', to: '@opencode/cli' }, '2.5.1', '1.19.6'),
    );
    expect(launch.steps).toEqual({
      remove: { file: 'npm.cmd', args: ['uninstall', '-g', '--prefix', NPM, 'opencode-ai'] },
      install: { file: 'npm.cmd', args: ['install', '-g', '--prefix', NPM, '@opencode/cli@2.5.1'] },
      restore: {
        file: 'npm.cmd',
        args: ['install', '-g', '--prefix', NPM, '--prefer-offline', 'opencode-ai@1.19.6'],
      },
    });
    expect(typedCommand(launchLine(launch))).toBe(
      `npm uninstall -g --prefix '${NPM}' opencode-ai; npm install -g --prefix '${NPM}' @opencode/cli@2.5.1`,
    );
  });

  it('updates OpenCode 2’s npm install within its own package, with nothing to move', () => {
    const plan = planFor(provider('opencode', newExe, '2.5.1'), context());
    expect(plan?.feed).toEqual({ kind: 'npm', package: '@opencode/cli' });
    expect(plan?.launch).toEqual({
      file: 'npm.cmd',
      args: ['install', '-g', '--prefix', NPM, '@opencode/cli@latest'],
    });
    expect(plan?.move).toBeUndefined();
    if (plan !== null) expect(launchAt(plan, '2.6.0', '2.5.1')).toBe(plan.launch);
  });

  it('moves nothing of a tool whose newer versions ship in the same package or elsewhere', () => {
    const grok = planFor(provider('grok', join(HOME, '.grok', 'bin', 'grok.exe')), context());
    expect(grok?.move).toBeUndefined();
    const codex = join(NPM, 'node_modules', '@openai', 'codex', 'bin', 'codex.exe');
    expect(planFor(provider('codex', codex), context())?.move).toBeUndefined();
  });
});
