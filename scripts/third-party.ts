/**
 * Writes `THIRD-PARTY-NOTICES.txt`: everything the app ships that others made,
 * with the license each asks to be passed on, and the marks of others by the
 * maker each belongs to. The packages are the list the build puts inside the
 * app (Settings › About).
 *
 *   pnpm build && node scripts/third-party.ts
 *
 * `pnpm package:check` fails when the file no longer says what ships.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import './lib/ts-hooks.ts';
import { NOTICES_FILE, parseNotices } from '../src/shared/notices.ts';
import { type Mark, noticesText } from './build/notices-text.ts';

const { APP_CATALOG } = await import('../src/shared/app-catalog.ts');

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const notices = parseNotices(
  JSON.parse(readFileSync(join(ROOT, 'out', 'renderer', NOTICES_FILE), 'utf8')),
);
if (notices === null) throw new Error('Build first: out/ holds no notices');

const TOOLS: Readonly<Record<string, string>> = {
  antigravity: 'Antigravity',
  claude: 'Claude Code',
  codex: 'Codex',
  cursor: 'Cursor',
  github: 'GitHub',
  grok: 'Grok',
  opencode: 'OpenCode',
  pi: 'Pi',
};

/** The marks of a folder of pictures: one for each id, its light and dark files together. */
function marksIn(folder: string, nameOf: (id: string) => string | undefined): Mark[] {
  const files = new Map<string, string[]>();
  for (const file of readdirSync(join(ROOT, folder)).sort()) {
    const id = file.replace(/(-(light|dark))?\.(svg|png)$/, '');
    files.set(id, [...(files.get(id) ?? []), `${folder}/${file}`]);
  }
  return [...files].map(([id, own]) => {
    const name = nameOf(id);
    if (name === undefined) throw new Error(`${folder}: whose mark is ${id}?`);
    return { id, name, files: own };
  });
}

const marks = [
  ...marksIn('src/renderer/assets/marks/svg', (id) => TOOLS[id]),
  ...marksIn('src/renderer/assets/apps', (id) => APP_CATALOG.find((app) => app.id === id)?.name),
];
writeFileSync(join(ROOT, 'THIRD-PARTY-NOTICES.txt'), noticesText(notices, marks));
process.stdout.write(
  `THIRD-PARTY-NOTICES.txt: ${notices.packages.length} packages, ${marks.length} marks\n`,
);
