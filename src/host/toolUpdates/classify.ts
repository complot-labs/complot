/**
 * What went wrong with an update, read from how it ended and what it printed, so the card can
 * say it in words with one thing to do. The words it looks for are the ones Windows, `cmd.exe`,
 * npm and Node print, in English and Spanish (the languages the app ships); anything else is
 * the plain "failed" with its exit code. A console writes in its own code page, so an accented
 * letter may arrive as a replacement character: the Spanish words match any letter there.
 */
import { accessSync, constants } from 'node:fs';
import type { UpdateFailure } from '../../shared/toolUpdates';
import type { Launch } from './plans';
import { asksSomething, lastLine, type RunEnd } from './runner';

/** Windows: "The requested operation requires elevation." */
export const ERROR_ELEVATION_REQUIRED = 740;
/** `cmd.exe`: the command is not a program it can find. */
export const CMD_NOT_FOUND = 9009;

export interface Classified {
  readonly end: RunEnd;
  readonly output: string;
  readonly launch: Launch;
  /** The folder the update writes to (`Plan.folder`). */
  readonly folder: string | null;
  /** The limit it was stopped at, when it was. */
  readonly limitMs: number;
}

/** Whether this process may write in a folder; null when there is none to look at. */
export type Writable = (folder: string) => boolean;

export const writable: Writable = (folder) => {
  try {
    accessSync(folder, constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

const ELEVATION = [
  /requires elevation/i,
  /requiere (?:elevaci.n|privilegios elevados)/i,
  /run (?:this|it|the command|your command|again)?\s*as (?:an )?administrator/i,
  /como administrador/i,
  /\bEACCES\b/,
  /permission denied/i,
  /permiso denegado/i,
];
/** Windows refused a write: a file held by a running program, or a folder this user may not write. */
const REFUSED = [
  /\bEPERM\b/,
  /operation not permitted/i,
  /access (?:is|was) denied/i,
  /acceso denegado/i,
  /os error 5\b/i,
];
const IN_USE = [
  /\bEBUSY\b/,
  /being used by another process/i,
  /utilizado por otro proceso/i,
  /resource busy or locked/i,
  /os error 32\b/i,
  /sharing violation/i,
];
const NETWORK = [
  /\bENOTFOUND\b/,
  /\bEAI_AGAIN\b/,
  /\bECONNREFUSED\b/,
  /\bECONNRESET\b/,
  /\bETIMEDOUT\b/,
  /\bENETUNREACH\b/,
  /\bEHOSTUNREACH\b/,
  /getaddrinfo/i,
  /network (?:is )?unreachable/i,
  /could not resolve host/i,
  /failed to fetch/i,
  /error sending request/i,
  /dns error/i,
  /no such host is known/i,
  /no se conoce (?:este|ese) host/i,
  /sin conexi.n/i,
];
const NOT_RECOGNISED = [
  /'([^']+)' is not recognized as an internal or external command/i,
  /"([^"]+)" no se reconoce como un comando interno o externo/i,
  /'([^']+)' no se reconoce como un comando interno o externo/i,
];

function any(patterns: readonly RegExp[], text: string): boolean {
  return patterns.some((pattern) => pattern.test(text));
}

/** The program as a person knows it: `npm`, not `C:\…\npm.cmd`. */
export function programName(file: string): string {
  const base = file.split(/[\\/]/).pop() ?? file;
  return base.replace(/\.(cmd|bat|exe)$/i, '');
}

/**
 * Why an update failed, or null when it ended well (the version is then read to tell an update
 * from one that changed nothing).
 */
export function classify(run: Classified, canWrite: Writable = writable): UpdateFailure | null {
  const { end, output } = run;
  if (end.how === 'question') return { kind: 'question' };
  if (end.how === 'timeout') return { kind: 'timeout', afterMs: run.limitMs };
  if (end.how === 'notStarted') {
    if (end.error !== null && /\bENOENT\b/.test(end.error)) {
      return { kind: 'missing', program: programName(run.launch.file) };
    }
    return { kind: 'start', message: end.error ?? '' };
  }
  if (end.how === 'stopped') return { kind: 'exit', code: null };
  const code = end.code;
  if (code === 0) return null;
  if (code === ERROR_ELEVATION_REQUIRED) return { kind: 'elevation', code };

  for (const pattern of NOT_RECOGNISED) {
    const match = pattern.exec(output);
    if (match !== null) return { kind: 'missing', program: programName(match[1] ?? '') };
  }
  if (code === CMD_NOT_FOUND) return { kind: 'missing', program: programName(run.launch.file) };

  if (any(IN_USE, output)) return { kind: 'inUse', code };
  if (any(ELEVATION, output)) return { kind: 'elevation', code };
  // Windows says "access denied" (npm: EPERM) both for a file a running program holds and for
  // a folder this user may not write to: the folder tells them apart.
  if (any(REFUSED, output)) {
    const folder = run.folder;
    return folder !== null && canWrite(folder)
      ? { kind: 'inUse', code }
      : { kind: 'elevation', code };
  }
  if (any(NETWORK, output)) return { kind: 'network', code };
  if (asksSomething(lastLine(output))) return { kind: 'question' };
  return { kind: 'exit', code };
}
