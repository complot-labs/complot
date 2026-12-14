/**
 * Generates every icon file from the one definition of the mark
 * (src/renderer/features/motif/mark/definition.ts), so the repository holds no
 * hand-made image.
 *
 *   node scripts/make-icons.ts
 *
 * Writes into resources/ (the list is in scripts/lib/icon-files.ts):
 *   icon.ico, icon.png, icons/icon-<n>.png, icon.svg   the app icon
 *   tray-on-dark.ico, tray-on-light.ico                the tray glyph for each taskbar theme
 *   tray-on-dark-attention.ico, tray-on-light-attention.ico   the same with the disc lit
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { iconFiles } from './lib/icon-files.ts';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../resources');

const written: string[] = [];
for (const file of iconFiles()) {
  const path = join(OUT, file.name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, file.data);
  written.push(file.name);
}
process.stdout.write(`wrote ${written.length} files to resources/: ${written.join(', ')}\n`);
