/**
 * Stand-in npm packages for proving what happens when several tools update into one npm prefix
 * at the same moment. Each package looks like a coding tool's: a command (`bin`), a script that
 * runs after install, a payload of a few megabytes and a tree of small files, so npm has real
 * work to do while another npm writes beside it. Packed with Windows' own `tar.exe` into a
 * tarball in this tree's scratch folder and installed from that file: nothing is read from or
 * sent to a registry, and nothing touches the person's own npm prefix or cache.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface StandInPackage {
  /** The package's name, scoped or not (`@standin/beta`). */
  readonly name: string;
  /** The command it puts in the prefix (`standin-beta`). */
  readonly command: string;
  readonly version: string;
  /** The tarball npm installs from. */
  readonly tarball: string;
  /** How many small files it carries under `lib/`. */
  readonly files: number;
  /** The payload's size in bytes. */
  readonly payload: number;
}

/** A deterministic payload: the same bytes for a version every time it is built. */
function payloadOf(size: number, seed: number): Buffer {
  const bytes = Buffer.alloc(size);
  let state = seed >>> 0 || 1;
  for (let index = 0; index < size; index++) {
    state = (state * 1664525 + 1013904223) >>> 0;
    bytes[index] = state >>> 24;
  }
  return bytes;
}

/**
 * Builds and packs one stand-in package at one version into `folder`. `files` small files and a
 * payload of `payload` bytes; its command prints `<name> <version>`; its after-install script
 * writes `installed-<version>.txt` beside itself, as a tool's own install script writes.
 */
export function packStandIn(
  folder: string,
  name: string,
  version: string,
  options: { readonly files?: number; readonly payload?: number } = {},
): StandInPackage {
  const files = options.files ?? 60;
  const payload = options.payload ?? 3 * 1024 * 1024;
  const command = name.replace(/^@[^/]+\//, '').replace(/[^\w-]/g, '-');
  const slug = `${command}-${version}`;
  const staging = join(folder, 'staging', slug);
  const root = join(staging, 'package');
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(join(root, 'bin'), { recursive: true });
  mkdirSync(join(root, 'lib'), { recursive: true });
  writeFileSync(
    join(root, 'package.json'),
    `${JSON.stringify(
      {
        name,
        version,
        bin: { [command]: 'bin/run.js' },
        scripts: { postinstall: 'node lib/after.js' },
        license: 'MIT',
      },
      null,
      2,
    )}\n`,
  );
  writeFileSync(
    join(root, 'bin', 'run.js'),
    `#!/usr/bin/env node\nprocess.stdout.write(${JSON.stringify(`${name} ${version}`)} + '\\n');\n`,
  );
  writeFileSync(
    join(root, 'lib', 'after.js'),
    `require('node:fs').writeFileSync(require('node:path').join(__dirname, 'installed-${version}.txt'), ${JSON.stringify(version)});\n`,
  );
  for (let index = 0; index < files; index++) {
    writeFileSync(join(root, 'lib', `part-${index}.js`), `module.exports = ${index};\n`);
  }
  writeFileSync(join(root, 'lib', 'payload.bin'), payloadOf(payload, version.length * 7919));
  mkdirSync(join(folder, 'tarballs'), { recursive: true });
  const tarball = join(folder, 'tarballs', `${slug}.tgz`);
  execFileSync(
    join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'),
    ['-czf', tarball, '-C', staging, 'package'],
    { windowsHide: true },
  );
  return { name, command, version, tarball, files, payload };
}

/**
 * The arguments that install a stand-in into `prefix` the way a tool's update installs itself
 * globally, with nothing of the person's npm in play: its own cache and user configuration in
 * the scratch folder, no audit, no funding message, no update notice, and no registry needed.
 */
export function installArgs(pkg: StandInPackage, prefix: string, scratch: string): string[] {
  return [
    'install',
    '-g',
    '--prefix',
    prefix,
    pkg.tarball,
    '--cache',
    join(scratch, 'npm-cache'),
    '--userconfig',
    join(scratch, 'npmrc'),
    '--no-audit',
    '--no-fund',
    '--no-update-notifier',
    '--offline',
  ];
}

/** The environment for those installs: a registry that answers nobody, so nothing leaves. */
export function installEnv(
  base: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined || key.toUpperCase().startsWith('COMPLOT_')) continue;
    if (key.toLowerCase().startsWith('npm_config_')) continue;
    env[key] = value;
  }
  env.npm_config_registry = 'http://127.0.0.1:9/';
  return env;
}

/** A stand-in for npm itself: the move of a tool's install to its next major's package. */
export interface StandInNpm {
  /** The program: `<npm> uninstall|install -g --prefix <prefix> [--prefer-offline] <package>`. */
  readonly path: string;
  /** How it was called, one line each, its arguments as given. */
  calls(): string[];
  /** Makes the next installs fail: the new package's, the old one's put back, or neither. */
  fail(steps: { readonly install?: boolean; readonly restore?: boolean }): void;
  /** Makes the next installs of the new package hang until stopped, or not. */
  hold(steps: { readonly install?: boolean }): void;
}

/**
 * Writes a stand-in npm into `folder` for the move of one stand-in tool (`standin-tools.ts`):
 * `uninstall` empties the tool's version file (the tool is gone), `install <name>@<version>`
 * writes that version into it, and `--prefer-offline` marks the put-back of the old one. Either
 * install fails on request the way npm does without a network (`ECONNRESET`, exit code 1). No
 * real npm, registry or package is involved.
 */
export function writeStandInNpm(folder: string, versionFile: string): StandInNpm {
  mkdirSync(folder, { recursive: true });
  const script = join(folder, 'npm-standin.cjs');
  const config = join(folder, 'npm-standin.json');
  const callsFile = join(folder, 'npm-standin.calls.txt');
  const path = join(folder, 'npm-standin.cmd');
  writeFileSync(
    script,
    [
      "const fs = require('node:fs');",
      `const config = JSON.parse(fs.readFileSync(${JSON.stringify(config)}, 'utf8'));`,
      'const args = process.argv.slice(2);',
      `fs.appendFileSync(${JSON.stringify(callsFile)}, args.join(' ') + '\\n');`,
      'const target = args[args.length - 1] ?? "";',
      "const at = target.lastIndexOf('@');",
      "const version = at > 0 ? target.slice(at + 1) : '';",
      "if (args[0] === 'uninstall') {",
      "  fs.writeFileSync(config.versionFile, '');",
      "  console.log('removed 3 packages in 1s');",
      '  process.exit(0);',
      '}',
      "if (args[0] === 'install') {",
      "  const back = args.includes('--prefer-offline');",
      '  if (!back && config.hold) {',
      "    console.log('npm http fetch GET 200 (held)');",
      '    setInterval(() => undefined, 60_000);',
      '    return;',
      '  }',
      '  if (back ? config.restore : config.install) {',
      "    console.error('npm error code ECONNRESET');",
      "    console.error('npm error network aborted');",
      '    process.exit(1);',
      '  }',
      "  fs.writeFileSync(config.versionFile, version + '\\r\\n');",
      "  console.log('added 3 packages in 2s');",
      '  process.exit(0);',
      '}',
      'process.exit(1);',
      '',
    ].join('\n'),
  );
  let failing: { readonly install?: boolean; readonly restore?: boolean } = {};
  let holding = false;
  const write = (): void =>
    writeFileSync(
      config,
      JSON.stringify({
        versionFile,
        install: failing.install ?? false,
        restore: failing.restore ?? false,
        hold: holding,
      }),
    );
  write();
  writeFileSync(callsFile, '');
  writeFileSync(
    path,
    ['@echo off', `"${process.execPath}" "${script}" %*`, 'exit /b %errorlevel%', ''].join('\r\n'),
  );
  return {
    path,
    calls: () =>
      readFileSync(callsFile, 'utf8')
        .split(/\r?\n/)
        .filter((line) => line.trim() !== ''),
    fail: (steps) => {
      failing = steps;
      write();
    },
    hold: (steps) => {
      holding = steps.install ?? false;
      write();
    },
  };
}
