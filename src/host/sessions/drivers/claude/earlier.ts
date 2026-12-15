/**
 * Claude Code's own earlier sessions in a folder, read from where the tool
 * keeps them: one JSON-lines file per session in its configuration folder,
 * under `projects/<the folder's path, every character but a letter or a digit
 * written as ->`. Only read, never written; only the head and the tail of a
 * file, however long the session.
 */

import { open, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { EarlierSession } from '../../../../shared/sessions';

/** The files looked at, newest first: more than a picker shows. */
const MAX_FILES = 60;
/** Where the first message is found: the start of the file. */
const HEAD_BYTES = 64 * 1024;
/** Where a later name (a rename) is found: the end of the file. */
const TAIL_BYTES = 16 * 1024;

/** The configuration folder: the one the person moved it to, else the tool's own. */
export function claudeConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  const moved = env.CLAUDE_CONFIG_DIR;
  return moved !== undefined && moved !== '' ? moved : join(homedir(), '.claude');
}

/** Where the tool keeps the sessions of `cwd`. */
export function projectFolder(configDir: string, cwd: string): string {
  return join(configDir, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));
}

type Json = Record<string, unknown>;

function parse(line: string): Json | null {
  if (!line.startsWith('{')) return null;
  try {
    const value: unknown = JSON.parse(line);
    return typeof value === 'object' && value !== null ? (value as Json) : null;
  } catch {
    return null;
  }
}

/** What the person typed in a user line: its text, unless the tool wrote it (a command's frame). */
function promptOf(line: Json): string | null {
  if (line.type !== 'user' || line.isMeta === true || line.isSidechain === true) return null;
  if (line.isCompactSummary === true) return null;
  const message = line.message as Json | undefined;
  const content = message?.content;
  let text: string | null = null;
  if (typeof content === 'string') text = content;
  else if (Array.isArray(content)) {
    for (const part of content) {
      const block = part as Json | null;
      if (block?.type === 'text' && typeof block.text === 'string') {
        text = block.text;
        break;
      }
    }
  }
  if (text === null) return null;
  const trimmed = text.trim();
  // `<command-name>`, `<local-command-stdout>` and the like are the tool's, not the person's.
  if (trimmed === '' || trimmed.startsWith('<')) return null;
  return trimmed;
}

/** A name the tool keeps for the session: the person's rename, else its own summary. */
function nameOf(line: Json): { kind: 'custom' | 'summary'; text: string } | null {
  if (line.type === 'custom-title' && typeof line.customTitle === 'string') {
    return { kind: 'custom', text: line.customTitle };
  }
  if (line.type === 'summary' && typeof line.summary === 'string') {
    return { kind: 'summary', text: line.summary };
  }
  return null;
}

async function readPart(path: string, size: number): Promise<{ head: string; tail: string }> {
  const file = await open(path, 'r');
  try {
    const headLength = Math.min(size, HEAD_BYTES);
    const head = Buffer.alloc(headLength);
    await file.read(head, 0, headLength, 0);
    let tail = '';
    if (size > HEAD_BYTES) {
      const tailLength = Math.min(size - HEAD_BYTES, TAIL_BYTES);
      const buffer = Buffer.alloc(tailLength);
      await file.read(buffer, 0, tailLength, size - tailLength);
      tail = buffer.toString('utf8');
    }
    return { head: head.toString('utf8'), tail };
  } finally {
    await file.close();
  }
}

/** One session file: its title (rename, first message, summary), or `null` when it holds no message. */
export function describeSession(head: string, tail: string): { title: string | null } | null {
  let prompt: string | null = null;
  let custom: string | null = null;
  let summary: string | null = null;
  const headLines = head.split('\n');
  // A head cut mid-line loses that line; a tail starts mid-line.
  if (tail !== '') headLines.pop();
  const tailLines = tail === '' ? [] : tail.split('\n').slice(1);
  for (const raw of [...headLines, ...tailLines]) {
    const line = parse(raw.trim());
    if (line === null) continue;
    prompt ??= promptOf(line);
    const name = nameOf(line);
    if (name?.kind === 'custom') custom = name.text;
    else if (name?.kind === 'summary') summary ??= name.text;
  }
  if (prompt === null && custom === null) return null;
  return { title: custom ?? prompt ?? summary };
}

/** The sessions of `cwd` the tool keeps in `configDir`, newest first. A folder it never used: none. */
export async function readEarlierSessions(
  configDir: string,
  cwd: string,
): Promise<EarlierSession[]> {
  const folder = projectFolder(configDir, cwd);
  let names: string[];
  try {
    names = await readdir(folder);
  } catch {
    return [];
  }
  const files: { id: string; path: string; size: number; at: number }[] = [];
  for (const name of names) {
    if (!name.endsWith('.jsonl')) continue;
    const path = join(folder, name);
    try {
      const facts = await stat(path);
      if (!facts.isFile() || facts.size === 0) continue;
      files.push({
        id: name.slice(0, -'.jsonl'.length),
        path,
        size: facts.size,
        at: facts.mtimeMs,
      });
    } catch {
      // Gone while it was read.
    }
  }
  files.sort((a, b) => b.at - a.at);
  const out: EarlierSession[] = [];
  for (const file of files.slice(0, MAX_FILES)) {
    try {
      const { head, tail } = await readPart(file.path, file.size);
      const described = describeSession(head, tail);
      if (described === null) continue;
      out.push({ id: file.id, title: described.title, updatedAt: Math.round(file.at) });
    } catch {
      // Unreadable: left out.
    }
  }
  return out;
}
