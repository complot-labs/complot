import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * The files the page asks for on its way to the first picture, read from the disk while Electron
 * itself is still starting: some sixty of them, which the page would otherwise wait for one round
 * trip after another. Which ones they are is written in the page's own document (its scripts,
 * what they import, its styles). Each is handed over once and forgotten; anything not here, or
 * asked for again, is read from the disk as always.
 */
export class StartFiles {
  readonly #files = new Map<string, Promise<Buffer<ArrayBuffer> | null>>();
  #known: Promise<void>;

  constructor(root: string) {
    this.#known = this.#read(root);
  }

  async #read(root: string): Promise<void> {
    const index = join(root, 'index.html');
    const page = readFile(index).catch(() => null);
    this.#files.set(index, page);
    const html = (await page)?.toString('utf8') ?? '';
    for (const path of startPaths(html)) {
      const file = join(root, path);
      this.#files.set(
        file,
        readFile(file).catch(() => null),
      );
    }
  }

  /** The file as it was read ahead, once; null when it was not. */
  async take(file: string): Promise<Buffer<ArrayBuffer> | null> {
    await this.#known;
    const read = this.#files.get(file);
    if (read === undefined) return null;
    this.#files.delete(file);
    return read;
  }

  /** The window shows: whatever the page did not ask for is let go. */
  drop(): void {
    this.#files.clear();
  }
}

/** The files the document names: beside itself, never anything with a way out of its folder. */
export function startPaths(html: string): string[] {
  const paths = [...html.matchAll(/(?:src|href)="[.]\/(assets\/[\w.-]+)"/g)].map((m) => m[1] ?? '');
  return [...new Set(paths)].filter((path) => path !== '' && !path.includes('..'));
}
