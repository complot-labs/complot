/** The first words of a message, as they name a thread until its title is written. */
import type { Language } from './i18n';
import { subjectOf } from './own-words';
import { type Attachment, THREAD_TITLE_MAX } from './sessions';

export function firstLine(text: string): string {
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed !== '') return trimmed;
  }
  return '';
}

/** Cuts at a word boundary and marks the cut. */
export function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** What a thread is called from its first message on. */
export function namedByMessage(
  text: string,
  attachments: readonly Attachment[] | undefined,
  language: Language,
): string {
  return clip(firstLine(subjectOf(text, attachments, language)), THREAD_TITLE_MAX);
}
