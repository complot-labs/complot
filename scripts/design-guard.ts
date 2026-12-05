/**
 * Fails when renderer code writes a color, a corner radius or a duration by
 * hand instead of using a token. Part of `pnpm lint`. The rules and the way to
 * allow one line are in src/renderer/styles/guard.ts.
 *
 *   node scripts/design-guard.ts [folder]
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { guardText, isGuarded } from '../src/renderer/styles/guard.ts';

const root = resolve(process.argv[2] ?? '.');
const start = join(root, 'src', 'renderer');

function* walk(folder: string): Generator<string> {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else yield path;
  }
}

let count = 0;
let files = 0;
for (const path of walk(start)) {
  const name = relative(root, path).split(sep).join('/');
  if (!isGuarded(name)) continue;
  files++;
  for (const finding of guardText(readFileSync(path, 'utf8'))) {
    count++;
    process.stdout.write(
      `${name}:${finding.line}  ${finding.rule}: ${finding.text}\n    ${finding.hint}\n`,
    );
  }
}
if (count > 0) {
  process.stdout.write(
    `\ndesign guard: ${count} hand-written value${count === 1 ? '' : 's'} in ${files} files\n`,
  );
  process.exit(1);
}
process.stdout.write(`design guard: ${files} files, nothing written by hand\n`);
