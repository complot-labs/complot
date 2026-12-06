import { describe, expect, it } from 'vitest';
import { pathInFolder, pathsFromFolder } from './paths';

describe('a path from the working folder', () => {
  it('is written from the folder when it is under it, with its own slashes', () => {
    expect(pathInFolder('C:\\work\\project\\hello.txt', 'C:\\work\\project')).toBe('hello.txt');
    expect(pathInFolder('C:\\work\\project\\src\\app.ts', 'C:\\work\\project\\')).toBe(
      'src\\app.ts',
    );
    expect(pathInFolder('c:/Work/Project/src/app.ts', 'C:\\work\\project')).toBe('src/app.ts');
    expect(pathInFolder('/home/ada/app/src/a.ts', '/home/ada/app')).toBe('src/a.ts');
    expect(pathInFolder('\\\\server\\share\\x\\a.txt', '\\\\server\\share')).toBe('x\\a.txt');
  });

  it('is null outside it, for the folder itself, for a relative path and without a folder', () => {
    expect(pathInFolder('C:\\work\\projectX\\a.txt', 'C:\\work\\project')).toBeNull();
    expect(pathInFolder('D:\\work\\project\\a.txt', 'C:\\work\\project')).toBeNull();
    expect(pathInFolder('C:\\work\\project', 'C:\\work\\project')).toBeNull();
    expect(pathInFolder('work\\project\\a.txt', 'C:\\work\\project')).toBeNull();
    expect(pathInFolder('/home/Ada/app/a.ts', '/home/ada/app')).toBeNull();
    expect(pathInFolder('C:\\work\\project\\a.txt', null)).toBeNull();
  });

  it('rewrites each path under the folder inside a line, and nothing else', () => {
    expect(pathsFromFolder('Write: C:\\work\\project\\hello.txt', 'C:\\work\\project')).toBe(
      'Write: hello.txt',
    );
    expect(
      pathsFromFolder(
        'C:\\work\\project\\src\\app.ts, c:/work/project/README.md',
        'C:\\work\\project',
      ),
    ).toBe('src\\app.ts, README.md');
    expect(pathsFromFolder('Read C:\\work\\projectX\\a.txt', 'C:\\work\\project')).toBe(
      'Read C:\\work\\projectX\\a.txt',
    );
    expect(pathsFromFolder('Read D:\\other\\C:\\work\\project\\a.txt', 'C:\\work\\project')).toBe(
      'Read D:\\other\\C:\\work\\project\\a.txt',
    );
    expect(pathsFromFolder('cd C:\\work\\project', 'C:\\work\\project')).toBe(
      'cd C:\\work\\project',
    );
    expect(pathsFromFolder('Edit /home/ada/app/a.ts', '/home/ada/app')).toBe('Edit a.ts');
    expect(pathsFromFolder('Edit C:\\work\\project\\a.ts', null)).toBe(
      'Edit C:\\work\\project\\a.ts',
    );
  });
});
