import { execFile } from 'node:child_process';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { DeskToolId } from '../../shared/desk';
import { letThrough } from '../kernel/first-start';
import { cleanEnv } from '../terminal/integration';
import { killTree } from '../terminal/processes';
import { TOOL_SPECS, type ToolProgram } from './tools';

/**
 * What the installed version of a tool accepts: its own `--help`, read once per version (kept by
 * the program's path, size and time) so a terminal does not wait for it.
 */

const HELP_MS = 30_000;
const MAX_HELP = 1024 * 1024;
/** What a help's text must hold to be one: a tool that only complained is asked again. */
const LOOKS_LIKE_HELP = /--[a-z]/;

interface Kept {
  readonly mark: string;
  readonly help: string;
}

export type HelpRunner = (
  program: ToolProgram,
  env: Readonly<Record<string, string>>,
) => Promise<string>;

/** Runs `<tool> --help`, hidden, both streams; its tree is stopped when it takes too long. */
export const runHelp: HelpRunner = async (program, env) => {
  await letThrough(program.file);
  return new Promise((resolve) => {
    const child = execFile(
      program.file,
      [...program.before, '--help'],
      {
        windowsHide: true,
        maxBuffer: MAX_HELP,
        env: { ...cleanEnv(process.env), ...env },
      },
      (_error, stdout, stderr) => {
        clearTimeout(timer);
        resolve(`${stdout}\n${stderr}`);
      },
    );
    const timer = setTimeout(() => {
      if (child.pid !== undefined) void killTree(child.pid);
    }, HELP_MS);
  });
};

/** Whether a file holds a text, read in pieces. */
function holdsText(file: string, text: string): Promise<boolean> {
  return new Promise((resolve) => {
    let tail = '';
    const stream = createReadStream(file, { encoding: 'latin1', highWaterMark: 1024 * 1024 });
    stream.on('data', (piece) => {
      const all = tail + String(piece);
      if (all.includes(text)) {
        resolve(true);
        stream.destroy();
        return;
      }
      tail = all.slice(-text.length);
    });
    stream.on('close', () => resolve(false));
    stream.on('error', () => resolve(false));
  });
}

function markOf(program: ToolProgram): string {
  const files = [program.file, ...program.before.filter((part) => !part.startsWith('-'))];
  return files
    .map((file) => {
      try {
        const { size, mtimeMs } = statSync(file);
        return `${file}|${size}|${Math.round(mtimeMs)}`;
      } catch {
        return file;
      }
    })
    .join('\n');
}

export class Helps {
  readonly #file: string;
  readonly #run: HelpRunner;
  readonly #kept = new Map<string, Kept>();
  readonly #asking = new Map<string, Promise<string>>();

  constructor(dataDir: string, run: HelpRunner = runHelp) {
    this.#file = join(dataDir, 'desk', 'helps.json');
    this.#run = run;
    try {
      const raw: unknown = JSON.parse(readFileSync(this.#file, 'utf8'));
      for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
        const kept = value as Partial<Kept> | null;
        if (typeof kept?.mark === 'string' && typeof kept.help === 'string') {
          this.#kept.set(id, { mark: kept.mark, help: kept.help });
        }
      }
    } catch {
      // The first start, or a file cut short: each tool is asked again.
    }
  }

  /** Whether this version was read already. */
  has(id: DeskToolId, program: ToolProgram): boolean {
    return this.#kept.get(id)?.mark === markOf(program);
  }

  /** The help of this version; empty when it could not be read (the tool then starts plainly). */
  of(id: DeskToolId, program: ToolProgram): Promise<string> {
    const mark = markOf(program);
    const kept = this.#kept.get(id);
    if (kept?.mark === mark) return Promise.resolve(kept.help);
    const key = `${id}\n${mark}`;
    let asking = this.#asking.get(key);
    if (asking === undefined) {
      asking = this.#ask(id, program, mark).finally(() => this.#asking.delete(key));
      this.#asking.set(key, asking);
    }
    return asking;
  }

  async #ask(id: DeskToolId, program: ToolProgram, mark: string): Promise<string> {
    let help = await this.#run(program, { ...TOOL_SPECS[id].env, ...program.env }).catch(() => '');
    if (!LOOKS_LIKE_HELP.test(help)) return '';
    const script = program.before[0];
    if (
      id === 'cursor' &&
      script !== undefined &&
      (await holdsText(script, '"--new-session-id <'))
    ) {
      help += '\n--new-session-id <uuid>';
    }
    this.#kept.set(id, { mark, help });
    await this.#save().catch(() => undefined);
    return help;
  }

  async #save(): Promise<void> {
    await mkdir(dirname(this.#file), { recursive: true });
    const temp = `${this.#file}.tmp`;
    await writeFile(temp, JSON.stringify(Object.fromEntries(this.#kept)));
    await rename(temp, this.#file);
  }
}
