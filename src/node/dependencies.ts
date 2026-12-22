import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Dependencies, readDependencies } from '../shared/dependencies';

/**
 * What a start in a folder would find of its packages: read from its
 * `package.json` and the names beside it. Null when the folder is no package.
 */
export async function dependenciesOf(folder: string): Promise<Dependencies | null> {
  const [manifest, names] = await Promise.all([
    readFile(join(folder, 'package.json'), 'utf8').then(
      (text) => {
        try {
          return JSON.parse(text) as unknown;
        } catch {
          return null;
        }
      },
      () => null,
    ),
    readdir(folder).catch(() => [] as string[]),
  ]);
  return readDependencies({ manifest, names });
}
