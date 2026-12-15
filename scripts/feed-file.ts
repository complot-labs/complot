/**
 * Writes `dist/latest.yml` for the installer `pnpm package` just built: the
 * second of the two files of a release (see scripts/package/feed-file.ts).
 *
 *   node scripts/feed-file.ts
 */
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { feedFileText } from './package/feed-file.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
  version: string;
};
// The installer's name as electron-builder.yml's `artifactName` writes it.
const file = `ComplotDesktop-Setup-${version}.exe`;
const path = join(DIST, file);

const hash = createHash('sha512');
for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
const text = feedFileText({
  version,
  file,
  sha512: hash.digest('base64'),
  size: statSync(path).size,
  date: new Date(),
});
writeFileSync(join(DIST, 'latest.yml'), text);
process.stdout.write(`dist/latest.yml: ${version}, ${file}\n`);
