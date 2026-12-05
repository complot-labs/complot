/**
 * The person's message as prompt content: the text, then each attachment in
 * the form the agent accepts. Pictures go as image blocks only to an agent
 * that says it takes them; files go as links the agent reads itself; a
 * selection goes as text with its place in the file.
 */

import { readFile, stat } from 'node:fs/promises';
import { extname } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Attachment } from '../../../../shared/sessions.ts';
import type { TurnInput } from '../../driver.ts';
import type { ContentBlock } from './protocol.ts';

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

const IMAGE_TYPES: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
};

export class AttachmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AttachmentError';
  }
}

export interface ContentWords {
  readonly imageType: (name: string) => string;
  readonly imageTooLarge: (name: string, megabytes: number) => string;
  readonly unreadable: (name: string) => string;
}

/** A selection as plain text: where it is, the lines, and the person's note. */
export function selectionText(attachment: Extract<Attachment, { kind: 'selection' }>): string {
  const place = `${attachment.path}:${attachment.startLine}-${attachment.endLine}`;
  const parts = [place, '```', attachment.text, '```'];
  if (attachment.note !== null && attachment.note.trim() !== '') parts.push(attachment.note);
  return parts.join('\n');
}

async function imageBlock(
  attachment: Extract<Attachment, { kind: 'image' }>,
  words: ContentWords,
): Promise<ContentBlock> {
  const mimeType = IMAGE_TYPES[extname(attachment.path).toLowerCase()];
  if (!mimeType) throw new AttachmentError(words.imageType(attachment.name));
  let size: number;
  try {
    size = (await stat(attachment.path)).size;
  } catch {
    throw new AttachmentError(words.unreadable(attachment.name));
  }
  if (size > MAX_IMAGE_BYTES) {
    throw new AttachmentError(words.imageTooLarge(attachment.name, MAX_IMAGE_BYTES / 1024 / 1024));
  }
  const data = await readFile(attachment.path);
  return { type: 'image', mimeType, data: data.toString('base64') };
}

/** Prompt blocks for one turn. `images: false` means the agent never receives pictures. */
export async function promptBlocks(
  input: TurnInput,
  options: { readonly images: boolean; readonly words: ContentWords },
): Promise<ContentBlock[]> {
  const blocks: ContentBlock[] = [];
  if (input.text.trim() !== '') blocks.push({ type: 'text', text: input.text });
  for (const attachment of input.attachments) {
    if (attachment.kind === 'selection') {
      blocks.push({ type: 'text', text: selectionText(attachment) });
    } else if (attachment.kind === 'image' && options.images) {
      blocks.push(await imageBlock(attachment, options.words));
    } else {
      blocks.push({
        type: 'resource_link',
        uri: pathToFileURL(attachment.path).href,
        name: attachment.name,
      });
    }
  }
  return blocks;
}

/** The message as one line of text, for tools that take text only. */
export function plainText(input: TurnInput): string {
  const parts = input.text.trim() === '' ? [] : [input.text];
  for (const attachment of input.attachments) {
    if (attachment.kind === 'selection') parts.push(selectionText(attachment));
    else parts.push(`@${attachment.path}`);
  }
  return parts.join('\n\n');
}
