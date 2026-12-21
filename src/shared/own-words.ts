import type { Attachment } from './sessions';

/**
 * What the person wrote, without the names of what they attached. The box shows files and
 * pictures in a row above the text, and the message that is sent opens with their names, in
 * that order, so the tool can tell one from another. For a person that is said already: the
 * bubble has the pictures right above it, and a thread named after its first message is not
 * called "Screenshot 2026-12-21.png". Only names at the very start are taken out, each once and
 * in the order of the attachments; a name among the words stays where it was written.
 *
 * Empty when the message holds nothing but what it attaches.
 */
export function ownWords(text: string, attachments: readonly Attachment[] | undefined): string {
  let at = 0;
  for (const attachment of attachments ?? []) {
    if (attachment.kind === 'selection' || attachment.name === '') continue;
    const end = at + attachment.name.length;
    if (!text.startsWith(attachment.name, at)) break;
    // The name must be a word of its own: "plan" is not the start of "planning".
    if (end < text.length && !/\s/.test(text.charAt(end))) break;
    at = end;
    while (at < text.length && /[ \t]/.test(text.charAt(at))) at++;
  }
  return at === 0 ? text : text.slice(at).replace(/^\s+/, '');
}
