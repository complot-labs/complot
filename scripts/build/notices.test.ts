import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { externalPackage, noticeTexts, packageFolder } from './notices';

const root = 'D:/work/app';
const work = mkdtempSync(join(tmpdir(), 'complot-notices-'));

afterAll(() => rmSync(work, { recursive: true, force: true }));

describe('the notices the build writes', () => {
  it('finds the package a bundled module comes from', () => {
    expect(
      packageFolder(
        'D:\\work\\app\\node_modules\\.pnpm\\react@19.3.1\\node_modules\\react\\index.js',
        root,
      ),
    ).toBe('D:/work/app/node_modules/.pnpm/react@19.3.1/node_modules/react');
    expect(
      packageFolder(
        '\0D:/work/app/node_modules/.pnpm/@base-ui+react@1.9.0/node_modules/@base-ui/react/esm/a.js?commonjs-proxy',
        root,
      ),
    ).toBe('D:/work/app/node_modules/.pnpm/@base-ui+react@1.9.0/node_modules/@base-ui/react');
    // A file the build emitted, named relative to the project.
    expect(packageFolder('node_modules/@fontsource-variable/geist/files/a.woff2', root)).toBe(
      'D:/work/app/node_modules/@fontsource-variable/geist',
    );
    // The app's own code is not a package.
    expect(packageFolder('D:/work/app/src/renderer/main.tsx', root)).toBeNull();
    expect(packageFolder('\0vite/preload-helper.js', root)).toBeNull();
  });

  it('keeps imports left for run time that are packages, not built-ins or files', () => {
    expect(externalPackage('node-pty')).toBe('node-pty');
    expect(externalPackage('@scope/pkg/sub/path.js')).toBe('@scope/pkg');
    expect(externalPackage('electron')).toBeNull();
    expect(externalPackage('node:fs')).toBeNull();
    expect(externalPackage('fs')).toBeNull();
    expect(externalPackage('./chunks/a.js')).toBeNull();
    expect(externalPackage('C:/x/y.js')).toBeNull();
  });

  it('reads license and notice files, and a licenses folder, and nothing else', () => {
    const folder = join(work, 'pkg');
    mkdirSync(join(folder, 'licenses'), { recursive: true });
    mkdirSync(join(folder, 'lib'), { recursive: true });
    writeFileSync(join(folder, 'LICENSE'), 'MIT text\r\n');
    writeFileSync(join(folder, 'NOTICE.md'), 'notice');
    writeFileSync(join(folder, 'README.md'), 'readme');
    writeFileSync(join(folder, 'licenses', 'LICENSE.ggml'), 'ggml text');
    writeFileSync(join(folder, 'lib', 'LICENSE'), 'not at the root');
    expect(noticeTexts(folder)).toEqual([
      { file: 'LICENSE', text: 'MIT text' },
      { file: 'licenses/LICENSE.ggml', text: 'ggml text' },
      { file: 'NOTICE.md', text: 'notice' },
    ]);
  });
});
