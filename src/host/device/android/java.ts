import { access, readdir, readFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';

/**
 * A Java home for the project's own Android build, found the way the SDK is found and set for
 * that build's terminal only: `JAVA_HOME` when it is set, the usual places (Android Studio's own
 * runtime, a `jdk` folder beside the SDK, the common installers' folders), then a folder the
 * person picked. The Android build of current React Native needs Java 17 or newer.
 */

export interface JavaHome {
  readonly root: string;
  /** The major version its `release` file names; null when it names none. */
  readonly version: number | null;
}

export interface JavaPlaces {
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The SDK's folder: a `jdk` beside it counts. */
  readonly sdkRoot: string | null;
  readonly picked?: string | null;
}

/** The oldest Java the build takes. */
export const JAVA_MIN = 17;

/** Folders under which installers put one folder per Java (`jdk-21.0.4`, ...). */
const INSTALLER_FOLDERS = ['Java', 'Eclipse Adoptium', 'Microsoft', 'Zulu', 'Amazon Corretto'];

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** Every folder a Java home may be, in the order they are tried, each once. */
export async function javaCandidates(places: JavaPlaces): Promise<string[]> {
  const out: string[] = [];
  const add = (path: string | null | undefined): void => {
    if (typeof path !== 'string' || path.trim() === '' || !isAbsolute(path.trim())) return;
    const clean = path.trim().replace(/[\\/]+$/, '');
    if (!out.some((known) => known.toLowerCase() === clean.toLowerCase())) out.push(clean);
  };
  add(places.env.JAVA_HOME);
  for (const base of [places.env.ProgramFiles, places.env.LOCALAPPDATA]) {
    if (!base) continue;
    add(join(base, 'Android', 'Android Studio', 'jbr'));
    add(join(base, 'Programs', 'Android Studio', 'jbr'));
  }
  if (places.sdkRoot !== null) add(join(dirname(places.sdkRoot), 'jdk'));
  const programs = places.env.ProgramFiles;
  if (programs) {
    for (const folder of INSTALLER_FOLDERS) {
      let names: string[] = [];
      try {
        names = await readdir(join(programs, folder));
      } catch {
        continue;
      }
      // The newest first: names carry their version.
      for (const name of names
        .filter((n) => /^(jdk|zulu|jre)/i.test(n))
        .sort()
        .reverse()) {
        add(join(programs, folder, name));
      }
    }
  }
  add(places.picked);
  return out;
}

/** The Java home in a folder, or null when it has no `bin\java.exe`. */
export async function javaAt(root: string): Promise<JavaHome | null> {
  if (!(await exists(join(root, 'bin', 'java.exe')))) return null;
  let version: number | null = null;
  try {
    const release = await readFile(join(root, 'release'), 'utf8');
    const named = /^JAVA_VERSION="?(\d+)(?:\.(\d+))?/m.exec(release);
    if (named !== null) {
      const major = Number(named[1]);
      // Java 8 and older name themselves 1.x.
      version = major === 1 ? Number(named[2] ?? 0) : major;
    }
  } catch {
    // No release file: the version is unknown, which the build itself will tell.
  }
  return { root, version };
}

/** The first Java home new enough for the build, or null. One of unknown version counts. */
export async function findJava(places: JavaPlaces): Promise<JavaHome | null> {
  for (const root of await javaCandidates(places)) {
    const java = await javaAt(root);
    if (java !== null && (java.version === null || java.version >= JAVA_MIN)) return java;
  }
  return null;
}
