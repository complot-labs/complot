import { hostAttachSource } from '../composer/host-attach';
import { pathsAsText } from './programs';

/** Where files let go on a terminal, or pasted into it, are on disk: one that is on none is kept first. */
export async function pathsOf(files: readonly File[]): Promise<string[]> {
  const paths: string[] = [];
  for (const file of files) {
    const path = hostAttachSource.pathOf(file);
    if (path !== null && path !== '') paths.push(path);
    else if (file.type.startsWith('image/')) {
      paths.push((await hostAttachSource.storeImage(file, file.name)).path);
    }
  }
  return paths;
}

/** The files as the text a terminal takes; empty when none of them has a place on disk. */
export const filesAsText = async (files: readonly File[]): Promise<string> =>
  pathsAsText(await pathsOf(files));

/** What was pasted is files and no words: a picture, or files copied in the system's file manager. */
export function pastedFiles(data: DataTransfer | null): readonly File[] {
  if (data === null || data.files.length === 0) return [];
  return data.getData('text/plain') === '' ? [...data.files] : [];
}
