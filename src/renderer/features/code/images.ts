import { host } from '../../lib/host';

/**
 * Local pictures for the thread: read through the files domain as `data:`
 * URLs, the only local source the page may load. A picture that was read
 * answers at once the next time; while it is being read the same promise is
 * handed out.
 */

const KEPT = 40;
const loaded = new Map<string, string | undefined>();
const reading = new Map<string, Promise<string | undefined>>();

const ABSOLUTE = /^(?:[A-Za-z]:[/\\]|[/\\])/;

function absolute(folder: string | null, path: string): string | null {
  if (ABSOLUTE.test(path)) return path;
  if (folder === null) return null;
  const separator = folder.includes('\\') ? '\\' : '/';
  return `${folder.replace(/[/\\]+$/, '')}${separator}${path}`;
}

/** The source of a picture named in a thread that works in `folder`. */
export function imageSource(
  folder: string | null,
  path: string,
): string | undefined | Promise<string | undefined> {
  const full = absolute(folder, path);
  if (full === null) return undefined;
  if (loaded.has(full)) return loaded.get(full);
  let wait = reading.get(full);
  if (wait === undefined) {
    wait = host
      .call('files.readImage', { path: full })
      .then(
        (picture) => picture.dataUrl,
        () => undefined,
      )
      .then((source) => {
        reading.delete(full);
        loaded.set(full, source);
        if (loaded.size > KEPT) {
          const oldest = loaded.keys().next();
          if (oldest.done !== true) loaded.delete(oldest.value);
        }
        return source;
      });
    reading.set(full, wait);
  }
  return wait;
}
