/**
 * Stand-in npm packages for proving what happens when several tools update into one npm prefix
 * at the same moment. Each package looks like a coding tool's: a command (`bin`), a script that
 * runs after install, a payload of a few megabytes and a tree of small files, so npm has real
 * work to do while another npm writes beside it. Packed with Windows' own `tar.exe` into a
 * tarball in this tree's scratch folder and installed from that file: nothing is read from or
 * sent to a registry, and nothing touches the person's own npm prefix or cache.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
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
