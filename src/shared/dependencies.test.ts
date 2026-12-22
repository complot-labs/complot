import { describe, expect, it } from 'vitest';
import {
  afterInstall,
  endedByItself,
  installCommand,
  installOf,
  installOutcome,
  missingInstall,
  packageManagerOf,
  readDependencies,
} from './dependencies';

const manifest = { name: 'shop', dependencies: { expo: '~54.0.0' } };

describe('the package manager of a folder', () => {
  it('is the one its lock file belongs to', () => {
    const cases: readonly (readonly [string, string])[] = [
      ['pnpm-lock.yaml', 'pnpm install'],
      ['yarn.lock', 'yarn install'],
      ['bun.lock', 'bun install'],
      ['bun.lockb', 'bun install'],
      ['package-lock.json', 'npm install'],
      ['npm-shrinkwrap.json', 'npm install'],
    ];
    for (const [lock, command] of cases) {
      const manager = packageManagerOf({ manifest, names: ['package.json', lock, 'src'] });
      expect(installCommand(manager), lock).toBe(command);
    }
  });

  it('is the lock file\u2019s even when the manifest names another, and the first of two locks', () => {
    expect(
      packageManagerOf({
        manifest: { ...manifest, packageManager: 'yarn@4.1.0' },
        names: ['package.json', 'pnpm-lock.yaml'],
      }),
    ).toBe('pnpm');
    expect(packageManagerOf({ manifest, names: ['package-lock.json', 'yarn.lock'] })).toBe('yarn');
  });

  it('is the one the manifest names without a lock file, else npm', () => {
    expect(
      packageManagerOf({ manifest: { ...manifest, packageManager: 'bun@1.2.0' }, names: [] }),
    ).toBe('bun');
    expect(
      packageManagerOf({ manifest: { ...manifest, packageManager: 'other@1.0.0' }, names: [] }),
    ).toBe('npm');
    expect(packageManagerOf({ manifest, names: ['package.json'] })).toBe('npm');
  });
});

describe('what a start would find', () => {
  it('says the packages are missing when the project lists some and has none installed', () => {
    expect(readDependencies({ manifest, names: ['package.json', 'yarn.lock'] })).toEqual({
      missing: true,
      manager: 'yarn',
      command: 'yarn install',
    });
    expect(
      readDependencies({ manifest, names: ['package.json', 'node_modules', 'yarn.lock'] })?.missing,
    ).toBe(false);
  });

  it('asks for nothing where there is nothing to install', () => {
    expect(
      readDependencies({ manifest: { name: 'plain' }, names: ['package.json'] })?.missing,
    ).toBe(false);
    expect(
      readDependencies({ manifest: { name: 'plain', dependencies: {} }, names: [] })?.missing,
    ).toBe(false);
    expect(readDependencies({ manifest: null, names: ['index.html'] })).toBeNull();
  });
});

describe('what a refused hook lacked', () => {
  it('is the install of a folder that has none, and nothing for one that has them', () => {
    const lacks = readDependencies({ manifest, names: ['package.json', 'pnpm-lock.yaml'] });
    const install = { folder: 'C:/work/shop', command: 'pnpm install' };
    expect(missingInstall('C:/work/shop', lacks)).toEqual(install);
    const has = readDependencies({ manifest, names: ['package.json', 'node_modules'] });
    expect(missingInstall('C:/work/shop', has)).toBeNull();
    expect(missingInstall('C:/work/shop', null)).toBeNull();
  });

  it('is read from an error that says it, and from no other', () => {
    const install = { folder: 'C:/work/shop', command: 'npm install' };
    expect(installOf({ output: 'x', install })).toEqual(install);
    expect(installOf({ output: 'x' })).toBeNull();
    expect(installOf({ install: { command: 'npm install' } })).toBeNull();
    expect(installOf(null)).toBeNull();
  });
});

describe('what an install came to', () => {
  const shell = { running: true, integration: true, busy: false, ended: null };

  it('runs while its command is in the foreground or has not begun', () => {
    expect(installOutcome({ ...shell, busy: true }, true)).toBe('running');
    expect(installOutcome(shell, true)).toBe('running');
    expect(afterInstall('running')).toBe('wait');
  });

  it('goes on with the start when the command ended well and the packages are there', () => {
    const outcome = installOutcome({ ...shell, ended: { exitCode: 0 } }, false);
    expect(outcome).toBe('done');
    expect(afterInstall(outcome)).toBe('start');
  });

  it('offers the install again when the command failed, or ended with nothing installed', () => {
    expect(installOutcome({ ...shell, ended: { exitCode: 1 } }, true)).toBe('failed');
    expect(installOutcome({ ...shell, ended: { exitCode: 1 } }, false)).toBe('failed');
    expect(installOutcome({ ...shell, ended: { exitCode: 0 } }, true)).toBe('failed');
    expect(afterInstall('failed')).toBe('offerAgain');
  });

  it('believes the folder where the shell reports no exit code, or is gone', () => {
    expect(installOutcome({ ...shell, ended: { exitCode: null } }, false)).toBe('done');
    expect(installOutcome({ ...shell, ended: { exitCode: null } }, true)).toBe('failed');
    expect(installOutcome({ ...shell, integration: false }, true)).toBe('running');
    expect(installOutcome({ ...shell, integration: false }, false)).toBe('done');
    expect(installOutcome({ ...shell, running: false }, true)).toBe('failed');
    expect(installOutcome(null, false)).toBe('done');
  });

  it('ended by itself only when its command did', () => {
    expect(endedByItself({ ...shell, ended: { exitCode: 0 } })).toBe(true);
    expect(endedByItself({ ...shell, integration: false })).toBe(true);
    // The terminal ended after the command had said how it went.
    expect(endedByItself({ ...shell, running: false, ended: { exitCode: 0 } })).toBe(true);
    // Closed, or stopped, in the middle of it.
    expect(endedByItself({ ...shell, running: false, ended: { exitCode: null } })).toBe(false);
    expect(endedByItself({ ...shell, running: false })).toBe(false);
    expect(endedByItself(null)).toBe(false);
  });
});
