/**
 * Syntax highlighting, off the main thread. Loaded the first time a finished
 * code block asks for it; typing and scrolling never wait for it.
 */
import hljs from 'highlight.js/lib/common';
import { type HighlightLines, linesFromMarkup } from './tokens';

export interface HighlightRequest {
  readonly id: number;
  readonly language: string;
  readonly code: string;
}

export interface HighlightResponse {
  readonly id: number;
  /** `null` when the language is not one the highlighter knows. */
  readonly lines: HighlightLines | null;
}

function highlight(language: string, code: string): HighlightLines | null {
  if (hljs.getLanguage(language) === undefined) return null;
  try {
    return linesFromMarkup(hljs.highlight(code, { language, ignoreIllegals: true }).value);
  } catch {
    return null;
  }
}

self.addEventListener('message', (event: MessageEvent<HighlightRequest>) => {
  const { id, language, code } = event.data;
  const response: HighlightResponse = { id, lines: highlight(language, code) };
  self.postMessage(response);
});
