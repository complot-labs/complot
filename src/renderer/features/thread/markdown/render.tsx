/**
 * Markdown tokens to elements. The parser comes from a library; every element
 * and every style here is the thread's own, and no markup from the text is
 * ever injected: raw HTML in an answer is shown as the text it is.
 */
import type { CSSProperties, ReactNode } from 'react';
import { mediaKindOf } from '../../../../shared/media';
import { Icon } from '../../../ui/Icon';
import { Tooltip } from '../../../ui/Tooltip';
import { folderInCode, folderInLink, foldersInText } from '../../folders/FolderChip';
import { CodeBlock } from '../CodeBlock';
import { localTarget } from '../media/derive';
import { ProseImage } from '../ProseImage';
import { decodeEntities, type Token, type Tokens } from './blocks';
import { asFileRef, type FileRef, splitFileRefs } from './paths';
import { isFenceOpen } from './repair';

export interface RenderContext {
  /** The block is still being written: its new words fade in. */
  readonly live: boolean;
  /** Words at or past this index fade in. */
  readonly fadeFrom: number;
  /** How far a word at or past `fadeFrom` has faded in, 0 – 1, at this render. */
  readonly fadeOf?: (index: number) => number;
  /** Counts the words of the block as they are drawn. */
  readonly words: { count: number };
  readonly onOpenLink: ((url: string) => void) | undefined;
  readonly onOpenFile: ((file: FileRef) => void) | undefined;
  /** Opens a local picture, clip or sound in the thread's viewer. */
  readonly onViewMedia?: ((path: string) => void) | undefined;
}

const SPACE = /(\s+)/;

/**
 * A word that is fading in: its opacity is written by the render, one step per
 * reveal tick, never a CSS animation (that would draw at the display's rate).
 */
function fadeStyle(index: number, context: RenderContext): CSSProperties | undefined {
  const opacity = context.fadeOf?.(index) ?? 1;
  return opacity >= 1 ? undefined : { opacity };
}

function fileLink(ref: FileRef, text: ReactNode, key: string, context: RenderContext): ReactNode {
  return (
    <a
      key={key}
      className="th-file"
      href={`#${ref.path}`}
      onClick={(event) => {
        event.preventDefault();
        context.onOpenFile?.(ref);
      }}
    >
      {text}
    </a>
  );
}

/** Plain text with its file references turned into quiet links. */
function withFiles(text: string, key: string, context: RenderContext): ReactNode {
  if (context.onOpenFile === undefined) return text;
  const parts = splitFileRefs(text);
  if (parts.length === 1 && typeof parts[0] === 'string')
    return foldersInText(text, key, context.live);
  return parts.map((part, index) =>
    typeof part === 'string'
      ? foldersInText(part, `${key}t${index}`, context.live)
      : fileLink(part, part.text, `${key}f${index}`, context),
  );
}

/** Text of a block. In a live block each new word is a span that fades in. */
function words(text: string, key: string, context: RenderContext): ReactNode {
  if (!context.live) return withFiles(text, key, context);
  const out: ReactNode[] = [];
  let plain = '';
  for (const piece of text.split(SPACE)) {
    if (piece === '') continue;
    if (piece.trim() === '') {
      plain += piece;
      continue;
    }
    const index = context.words.count++;
    const content = withFiles(piece, `${key}w${index}`, context);
    if (index < context.fadeFrom && typeof content === 'string') {
      plain += piece;
      continue;
    }
    if (plain !== '') {
      out.push(plain);
      plain = '';
    }
    out.push(
      <span
        key={`w${index}`}
        style={index < context.fadeFrom ? undefined : fadeStyle(index, context)}
      >
        {content}
      </span>,
    );
  }
  if (plain !== '') out.push(plain);
  return out;
}

/** `http`, `https` and `mailto` open outside; a relative address is a file of the project. */
function linkTarget(href: string): { url: string } | { file: FileRef } | null {
  if (/^(?:https?:\/\/|mailto:)/i.test(href)) return { url: href };
  // A drive letter is not a scheme: `C:%5Cwork%5Cplot.pdf` is a file.
  if (/^[a-z]:(?:[\\/]|%5c)/i.test(href)) {
    const path = decodeURI(href);
    return { file: asFileRef(path) ?? { path, line: null, column: null } };
  }
  if (href === '' || href.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(href)) return null;
  const file = asFileRef(decodeURI(href.split('#')[0] ?? ''));
  return file === null ? null : { file };
}

function renderLink(token: Tokens.Link, key: string, context: RenderContext): ReactNode {
  const children = renderInline(token.tokens, key, context);
  const view = context.onViewMedia;
  const local = view === undefined ? null : localTarget(token.href);
  const kind = local === null ? null : mediaKindOf(local);
  if (view !== undefined && local !== null && kind !== null && kind !== 'file') {
    return (
      <a
        key={key}
        className="th-file"
        href={`#${local}`}
        onClick={(event) => {
          event.preventDefault();
          view(local);
        }}
      >
        {children}
      </a>
    );
  }
  let target: ReturnType<typeof linkTarget> = null;
  try {
    target = linkTarget(token.href);
  } catch {
    target = null;
  }
  if (target === null) {
    // The address is still arriving, or is not one the app opens: the text keeps the look of a link.
    const pending = (
      <span key={key} className="th-link-pending">
        {children}
      </span>
    );
    return folderInLink(token.href, children, pending, key, context.live);
  }
  if ('file' in target) {
    const link = fileLink(target.file, children, key, context);
    return folderInLink(token.href, children, link, key, context.live);
  }
  const { url } = target;
  return (
    <Tooltip key={key} label={url} side="top" align="start">
      <a
        href={url}
        onClick={(event) => {
          event.preventDefault();
          context.onOpenLink?.(url);
        }}
      >
        {children}
      </a>
    </Tooltip>
  );
}

export function renderInline(
  tokens: readonly Token[] | undefined,
  key: string,
  context: RenderContext,
): ReactNode {
  if (tokens === undefined) return null;
  return tokens.map((token, index) => {
    const id = `${key}.${index}`;
    switch (token.type) {
      case 'text': {
        const nested = (token as Tokens.Text).tokens;
        if (nested !== undefined) return renderInline(nested, id, context);
        return words(decodeEntities((token as Tokens.Text).text), id, context);
      }
      case 'escape':
        return words((token as Tokens.Escape).text, id, context);
      case 'strong':
        return (
          <strong key={id}>{renderInline((token as Tokens.Strong).tokens, id, context)}</strong>
        );
      case 'em':
        return <em key={id}>{renderInline((token as Tokens.Em).tokens, id, context)}</em>;
      case 'del':
        return <del key={id}>{renderInline((token as Tokens.Del).tokens, id, context)}</del>;
      case 'codespan': {
        const text = (token as Tokens.Codespan).text;
        const index = context.live ? context.words.count++ : -1;
        const fade = context.live && index >= context.fadeFrom;
        const code = (
          <code key={id} style={fade ? fadeStyle(index, context) : undefined}>
            {text}
          </code>
        );
        const file = context.onOpenFile === undefined ? null : asFileRef(text);
        if (file === null) return folderInCode(text, code, id, context.live);
        return fileLink(file, code, id, context);
      }
      case 'br':
        return <br key={id} />;
      case 'link':
        return renderLink(token as Tokens.Link, id, context);
      case 'image': {
        const image = token as Tokens.Image;
        return <ProseImage key={id} src={image.href} alt={image.text} />;
      }
      case 'html':
        return words((token as Tokens.HTML).text, id, context);
      default: {
        const generic = token as Tokens.Generic;
        if (generic.tokens !== undefined) return renderInline(generic.tokens, id, context);
        return typeof generic.text === 'string' ? words(generic.text, id, context) : null;
      }
    }
  });
}

function renderListItem(item: Tokens.ListItem, key: string, context: RenderContext): ReactNode {
  return (
    <li key={key} data-task={item.task ? '' : undefined}>
      {item.task && (
        <span className="th-task" data-checked={item.checked ? '' : undefined} aria-hidden="true">
          {item.checked && <Icon name="check" size={12} />}
        </span>
      )}
      {item.tokens.map((token, index) =>
        token.type === 'checkbox' ? null : renderBlock(token, `${key}.${index}`, context),
      )}
    </li>
  );
}

function renderCell(
  cell: Tokens.TableCell,
  key: string,
  context: RenderContext,
  header: boolean,
): ReactNode {
  const Tag = header ? 'th' : 'td';
  return (
    <Tag key={key} data-align={cell.align ?? undefined} scope={header ? 'col' : undefined}>
      {renderInline(cell.tokens, key, context)}
    </Tag>
  );
}

const HEADINGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const;

/** One block-level token: a paragraph, a list, a code block, a table… */
export function renderBlock(token: Token, key: string, context: RenderContext): ReactNode {
  switch (token.type) {
    case 'space':
    case 'def':
      return null;
    case 'paragraph':
      return <p key={key}>{renderInline((token as Tokens.Paragraph).tokens, key, context)}</p>;
    case 'heading': {
      const heading = token as Tokens.Heading;
      const Tag = HEADINGS[Math.min(6, Math.max(1, heading.depth)) - 1] ?? 'h3';
      return <Tag key={key}>{renderInline(heading.tokens, key, context)}</Tag>;
    }
    case 'text': {
      // The text of a tight list item: inline content without a paragraph around it.
      const text = token as Tokens.Text;
      if (text.tokens !== undefined) return renderInline(text.tokens, key, context);
      return words(decodeEntities(text.text), key, context);
    }
    case 'list': {
      const list = token as Tokens.List;
      const items = list.items.map((item, index) =>
        renderListItem(item, `${key}.${index}`, context),
      );
      if (!list.ordered) return <ul key={key}>{items}</ul>;
      const start = typeof list.start === 'number' && list.start !== 1 ? list.start : undefined;
      return (
        <ol key={key} start={start}>
          {items}
        </ol>
      );
    }
    case 'blockquote':
      return (
        <blockquote key={key}>
          {(token as Tokens.Blockquote).tokens.map((child, index) =>
            renderBlock(child, `${key}.${index}`, context),
          )}
        </blockquote>
      );
    case 'code': {
      const code = token as Tokens.Code;
      return (
        <CodeBlock
          key={key}
          code={code.text}
          info={code.lang ?? ''}
          open={context.live && isFenceOpen(code.raw)}
        />
      );
    }
    case 'table': {
      const table = token as Tokens.Table;
      return (
        <div key={key} className="th-table">
          <table>
            <thead>
              <tr>
                {table.header.map((cell, index) =>
                  renderCell(cell, `${key}.h${index}`, context, true),
                )}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, at) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: rows of a table have no identity but their position
                <tr key={at}>
                  {row.map((cell, index) =>
                    renderCell(cell, `${key}.${at}.${index}`, context, false),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case 'hr':
      return <hr key={key} />;
    case 'html':
      return <p key={key}>{words((token as Tokens.HTML).text.trim(), key, context)}</p>;
    default: {
      const generic = token as Tokens.Generic;
      if (generic.tokens !== undefined) {
        return <p key={key}>{renderInline(generic.tokens, key, context)}</p>;
      }
      return typeof generic.text === 'string' ? (
        <p key={key}>{words(generic.text, key, context)}</p>
      ) : null;
    }
  }
}
