import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findJava, javaAt, javaCandidates } from './java';

const dirs: string[] = [];
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'complot-java-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A Java home with its program and, when given, the release file naming its version. */
const javaHome = (root: string, version: string | null): string => {
  mkdirSync(join(root, 'bin'), { recursive: true });
  writeFileSync(join(root, 'bin', 'java.exe'), '');
  if (version !== null) writeFileSync(join(root, 'release'), `JAVA_VERSION="${version}"\n`);
  return root;
};

describe('a Java home for the build, found as the SDK is', () => {
  it('looks at the variable, Android Studio, beside the SDK, the installers, then the picked one', async () => {
    const programs = tempDir();
    javaHome(join(programs, 'Eclipse Adoptium', 'jdk-17.0.12-hotspot'), '17.0.12');
    javaHome(join(programs, 'Eclipse Adoptium', 'jdk-21.0.4-hotspot'), '21.0.4');
    const list = await javaCandidates({
      env: { JAVA_HOME: 'C:\\jdk\\', ProgramFiles: programs, LOCALAPPDATA: 'C:\\Local' },
      sdkRoot: 'D:\\Android\\Sdk',
      picked: 'E:\\picked-jdk',
    });
    expect(list[0]).toBe('C:\\jdk');
    expect(list).toContain(join(programs, 'Android', 'Android Studio', 'jbr'));
    expect(list).toContain(join('D:\\Android', 'jdk'));
    // The newest an installer holds is tried before the older one.
    const newer = list.indexOf(join(programs, 'Eclipse Adoptium', 'jdk-21.0.4-hotspot'));
    const older = list.indexOf(join(programs, 'Eclipse Adoptium', 'jdk-17.0.12-hotspot'));
    expect(newer).toBeGreaterThan(-1);
    expect(newer).toBeLessThan(older);
    expect(list.at(-1)).toBe('E:\\picked-jdk');
  });

  it('takes a folder with bin\\java.exe, reads its version, and passes over one too old', async () => {
    const root = tempDir();
    const old = javaHome(join(root, 'old'), '1.8.0_402');
    const fresh = javaHome(join(root, 'fresh'), '17.0.12');
    expect(await javaAt(join(root, 'none'))).toBeNull();
    expect((await javaAt(old))?.version).toBe(8);
    expect((await javaAt(fresh))?.version).toBe(17);
    const found = await findJava({ env: { JAVA_HOME: old }, sdkRoot: null, picked: fresh });
    expect(found?.root).toBe(fresh);
  });

  it('finds nothing where there is nothing', async () => {
    expect(await findJava({ env: {}, sdkRoot: null, picked: null })).toBeNull();
  });
});
