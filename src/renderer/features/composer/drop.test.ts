import { describe, expect, it } from 'vitest';
import { isFileDrag } from './drop';

describe('what counts as files dropped on a chat', () => {
  it('is files from outside the window', () => {
    expect(isFileDrag(['Files'], false)).toBe(true);
    expect(isFileDrag(['text/uri-list', 'Files'], false)).toBe(true);
  });

  it('is never dragged text, a link, a tab or a row of the app', () => {
    expect(isFileDrag(['text/plain'], false)).toBe(false);
    expect(isFileDrag(['text/uri-list', 'text/html'], false)).toBe(false);
    expect(isFileDrag(['application/x-complot-tab'], false)).toBe(false);
    expect(isFileDrag([], false)).toBe(false);
  });

  it('is never a drag that began in the window, even one that carries a file', () => {
    // A picture of the thread dragged: Chromium hands it over as a file too.
    expect(isFileDrag(['text/uri-list', 'text/html', 'Files'], true)).toBe(false);
  });
});
