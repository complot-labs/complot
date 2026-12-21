import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NO_CHECKS_CONFIG } from '../../shared/checks';
import {
  applyConfig,
  classifyScript,
  detectChecks,
  type Files,
  managerOf,
  ownSpec,
  scriptChecks,
} from './detect';

/** A folder tree in memory: paths that exist, files with text, programs on PATH. */
function fakeFiles(
  entries: Readonly<Record<string, string | true>>,
  programs: readonly string[] = ['pnpm', 'npm', 'yarn', 'bun', 'go', 'cargo'],
): Files {
  const at = (path: string) => path.replace(/\\/g, '/');
  const known = new Map(Object.entries(entries).map(([path, value]) => [at(path), value]));
  return {
    exists: (path) => known.has(at(path)),
    read: async (path) => {
      const value = known.get(at(path));
      if (typeof value !== 'string') throw new Error(`no file ${path}`);
      return value;
    },
    onPath: (program) => programs.includes(program),
  };
}

const ROOT = join('/', 'p', 'app');

describe('classifyScript', () => {
  const cases: readonly (readonly [string, string, string | null])[] = [
    ['typecheck', 'tsc --noEmit', 'types'],
    ['type-check', 'vue-tsc --noEmit', 'types'],
    ['check:types', 'tsc -b', 'types'],
    ['tsc', 'tsc', 'types'],
    ['lint', 'eslint .', 'lint'],
    ['lint:css', 'stylelint "**/*.css"', 'lint'],
    ['format:check', 'prettier --check .', 'format'],
    ['check', 'svelte-check', 'check'],
    ['verify', 'tsc && eslint .', 'check'],
    ['test', 'vitest', 'test'],
    ['test:unit', 'vitest run', 'test'],
    ['test', 'jest --watchAll=false', 'test'],
    // Never end by themselves.
    ['dev', 'vite', null],
    ['start', 'next start', null],
    ['test:watch', 'vitest', null],
    ['test', 'vitest --watch', null],
    ['test', 'jest --watchAll', null],
    ['test', 'react-scripts test', null],
    ['typecheck:watch', 'tsc --noEmit -w', null],
    ['preview', 'vite preview', null],
    ['check', 'vite', null],
    // Write somewhere.
    ['lint:fix', 'eslint . --fix', null],
    ['lint', 'eslint . --fix', null],
    ['format', 'prettier --write .', null],
    ['prettier', 'prettier -w .', null],
    ['check', 'biome check --write .', null],
    ['db:seed', 'tsx seed.ts', null],
    ['seed', 'node seed.js', null],
    ['migrate', 'prisma migrate deploy', null],
    ['deploy', 'vercel deploy', null],
    ['publish', 'npm publish', null],
    ['release', 'changeset publish', null],
    ['test:db', 'vitest run db', null],
    ['check', 'prisma db push', null],
    ['build', 'vite build', null],
    ['ci', 'pnpm lint && pnpm test && pnpm deploy', null],
    // Need more than the folder.
    ['test:e2e', 'playwright test', null],
    ['e2e', 'cypress run', null],
    ['test:coverage', 'vitest run --coverage', null],
    // Say nothing about checking.
    ['postinstall', 'patch-package', null],
    ['storybook', 'storybook dev', null],
    ['hello', 'echo hi', null],
  ];
  for (const [name, command, kind] of cases) {
    it(`${name}: ${command} -> ${kind ?? 'not a check'}`, () => {
      expect(classifyScript(name, command)?.kind ?? null).toBe(kind);
    });
  }

  it('marks tests, and a general check that runs tests', () => {
    expect(classifyScript('test', 'vitest run')?.tests).toBe(true);
    expect(classifyScript('typecheck', 'tsc')?.tests).toBe(false);
    expect(classifyScript('check', 'tsc && vitest run')?.tests).toBe(true);
    expect(classifyScript('check', 'svelte-check')?.tests).toBe(false);
  });
});

describe('scriptChecks', () => {
  it('runs each script with the manager, by its own name, quick ones first', () => {
    const checks = scriptChecks(
      { test: 'vitest run', lint: 'eslint .', typecheck: 'tsc --noEmit', dev: 'vite' },
      'pnpm',
    );
    expect(checks.map((check) => [check.name, check.command, check.tests])).toEqual([
      ['typecheck', 'pnpm run typecheck', false],
      ['lint', 'pnpm run lint', false],
      ['test', 'pnpm run test', true],
    ]);
    expect(checks.every((check) => check.found)).toBe(true);
    expect(scriptChecks({ lint: 'eslint .' }, 'yarn')[0]?.command).toBe('yarn run lint');
    expect(scriptChecks({ lint: 'eslint .' }, 'npm')[0]?.command).toBe('npm run lint');
  });

  it('lets a general check that runs the static ones stand for them', () => {
    const checks = scriptChecks(
      { check: 'pnpm typecheck && pnpm lint', typecheck: 'tsc', lint: 'eslint .', test: 'vitest' },
      'pnpm',
    );
    expect(checks.map((check) => check.name)).toEqual(['check', 'test']);
  });

  it('runs the parts of a general check that runs tests on their own', () => {
    const checks = scriptChecks(
      { check: 'npm run typecheck && npm run test', typecheck: 'tsc', test: 'vitest' },
      'npm',
    );
    expect(checks.map((check) => check.name)).toEqual(['typecheck', 'test']);
  });

  it('never puts an unsafe name on a command line', () => {
    expect(scriptChecks({ 'lint & del x': 'eslint .', 'lint"': 'eslint' }, 'npm')).toEqual([]);
  });
});

describe('managerOf', () => {
  it('reads the lock file first, then the manifest, then npm', () => {
    expect(managerOf(ROOT, undefined, fakeFiles({ [join(ROOT, 'pnpm-lock.yaml')]: true }))).toBe(
      'pnpm',
    );
    expect(managerOf(ROOT, undefined, fakeFiles({ [join(ROOT, 'yarn.lock')]: true }))).toBe('yarn');
    expect(managerOf(ROOT, undefined, fakeFiles({ [join(ROOT, 'bun.lockb')]: true }))).toBe('bun');
    expect(
      managerOf(ROOT, 'pnpm@9.0.0', fakeFiles({ [join(ROOT, 'package-lock.json')]: true })),
    ).toBe('npm');
    expect(managerOf(ROOT, 'yarn@4.1.0', fakeFiles({}))).toBe('yarn');
    expect(managerOf(ROOT, undefined, fakeFiles({}))).toBe('npm');
  });

  it('finds the lock file of a workspace above the folder, up to the repository', () => {
    const pkg = join(ROOT, 'packages', 'web');
    expect(managerOf(pkg, undefined, fakeFiles({ [join(ROOT, 'pnpm-lock.yaml')]: true }))).toBe(
      'pnpm',
    );
    const files = fakeFiles({ [join(pkg, '.git')]: true, [join(ROOT, 'pnpm-lock.yaml')]: true });
    expect(managerOf(pkg, undefined, files)).toBe('npm');
  });
});

describe('detectChecks', () => {
  const manifest = JSON.stringify({
    scripts: { typecheck: 'tsc --noEmit', lint: 'eslint .', test: 'vitest', dev: 'vite' },
  });

  it('finds the scripts that are checks, with the project manager', async () => {
    const found = await detectChecks(
      ROOT,
      fakeFiles({
        [join(ROOT, 'package.json')]: manifest,
        [join(ROOT, 'pnpm-lock.yaml')]: true,
        [join(ROOT, 'node_modules')]: true,
      }),
    );
    expect(found.found.map((check) => check.command)).toEqual([
      'pnpm run typecheck',
      'pnpm run lint',
      'pnpm run test',
    ]);
    expect(found.unready).toEqual([]);
  });

  it('leaves them out while the dependencies are not installed or the manager is missing', async () => {
    const bare = await detectChecks(
      ROOT,
      fakeFiles({ [join(ROOT, 'package.json')]: manifest, [join(ROOT, 'pnpm-lock.yaml')]: true }),
    );
    expect(bare.found).toEqual([]);
    expect(bare.unready.length).toBe(3);
    const noManager = await detectChecks(
      ROOT,
      fakeFiles(
        {
          [join(ROOT, 'package.json')]: manifest,
          [join(ROOT, 'pnpm-lock.yaml')]: true,
          [join(ROOT, 'node_modules')]: true,
        },
        ['npm'],
      ),
    );
    expect(noManager.found).toEqual([]);
  });

  it('reads a project with no manifest, or a broken one, as having no checks', async () => {
    expect((await detectChecks(ROOT, fakeFiles({}))).found).toEqual([]);
    const broken = fakeFiles({
      [join(ROOT, 'package.json')]: '{ nope',
      [join(ROOT, 'node_modules')]: true,
    });
    expect((await detectChecks(ROOT, broken)).found).toEqual([]);
  });

  it('finds Go and Rust only with their tool on PATH', async () => {
    const go = await detectChecks(ROOT, fakeFiles({ [join(ROOT, 'go.mod')]: true }));
    expect(go.found.map((check) => [check.command, check.tests])).toEqual([
      ['go vet ./...', false],
      ['go test ./...', true],
    ]);
    const rust = await detectChecks(ROOT, fakeFiles({ [join(ROOT, 'Cargo.toml')]: true }, []));
    expect(rust.found).toEqual([]);
  });
});

describe('applyConfig', () => {
  it('takes out what the person removed and adds their own', async () => {
    const detected = await detectChecks(
      ROOT,
      fakeFiles({
        [join(ROOT, 'package.json')]: JSON.stringify({
          scripts: { lint: 'eslint .', test: 'jest' },
        }),
        [join(ROOT, 'node_modules')]: true,
      }),
    );
    const { checks, removed } = applyConfig(detected, {
      ...NO_CHECKS_CONFIG,
      removed: ['script:lint'],
      own: [
        { name: 'schema', command: 'node scripts/check-schema.js' },
        { name: 'py', command: 'pytest -q' },
      ],
    });
    expect(checks.map((check) => [check.id, check.tests, check.found])).toEqual([
      ['script:test', true, true],
      ['own:0', false, false],
      ['own:1', true, false],
    ]);
    expect(removed.map((check) => check.id)).toEqual(['script:lint']);
    expect(ownSpec({ name: 'unit tests', command: 'pytest' }, 3).tests).toBe(true);
  });
});
