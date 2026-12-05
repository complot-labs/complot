import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Every section imports the shell to register itself when its file loads. If
 * the shell's public surface imported the registry of sections, a section
 * could load before `shell` exists, and the window would never start. These
 * tests walk the static imports to keep that from coming back.
 */

const here = dirname(fileURLToPath(import.meta.url));
const renderer = resolve(here, '../renderer');

function resolveImport(from: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const base = resolve(dirname(from), spec);
  if (existsSync(base) && statSync(base).isFile()) return base;
  for (const ending of ['.ts', '.tsx', '/index.ts', '/index.tsx']) {
    // Through resolve(): on Windows the joined text mixes both separators.
    if (existsSync(base + ending)) return resolve(base + ending);
  }
  return null;
}

/** The files a file imports at run time: type-only imports are erased and do not count. */
function importsOf(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  const found = new Set<string>();
  const statement = /^(?:import|export)\s+(type\s+)?(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/gm;
  for (const match of text.matchAll(statement)) {
    if (match[1] !== undefined) continue;
    const target = resolveImport(file, match[2] ?? '');
    if (target !== null && /\.tsx?$/.test(target)) found.add(target);
  }
  return [...found];
}

/** The first chain of imports from one file to another, or null. */
function pathBetween(from: string, to: string): string[] | null {
  const seen = new Set<string>();
  const chain: string[] = [];
  const walk = (file: string): boolean => {
    if (seen.has(file)) return false;
    seen.add(file);
    chain.push(file);
    if (file === to && chain.length > 1) return true;
    for (const next of importsOf(file)) if (walk(next)) return true;
    chain.pop();
    return false;
  };
  return walk(from) ? chain.map((file) => relative(renderer, file).replaceAll('\\', '/')) : null;
}

const file = (path: string): string => resolve(renderer, path);

describe('the shell and the sections that register with it', () => {
  it('finds a chain of imports where there is one', () => {
    // The walker has to be able to see: the shell does draw the registered sections.
    expect(
      pathBetween(file('features/shell/Shell.tsx'), file('registries/workspaces.ts')),
    ).not.toBeNull();
    expect(
      pathBetween(file('features/agents/AgentsMain.tsx'), file('features/shell/index.ts')),
    ).not.toBeNull();
  });

  it('keeps the registry of sections out of the shell’s public surface', () => {
    expect(
      pathBetween(file('features/shell/index.ts'), file('registries/workspaces.ts')),
    ).toBeNull();
  });

  it('keeps the sections out of what the app services load first', () => {
    // The notifications seams load before the shell is drawn; they must not pull a section in.
    expect(
      pathBetween(file('features/notify/seams.ts'), file('registries/workspaces.ts')),
    ).toBeNull();
  });
});
