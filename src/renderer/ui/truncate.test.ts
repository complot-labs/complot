import { describe, expect, it } from 'vitest';
import { splitMiddle } from './truncate';

describe('splitMiddle', () => {
  it('leaves short values whole', () => {
    expect(splitMiddle('main')).toEqual(['main', '']);
    expect(splitMiddle('feature/login', 12)).toEqual(['feature/login', '']);
  });

  it('keeps the last segment of a path', () => {
    expect(splitMiddle('src/renderer/features/shell/Shell.tsx')).toEqual([
      'src/renderer/features/shell',
      '/Shell.tsx',
    ]);
    const windows = ['C:', 'Users', 'someone', 'projects', 'app', 'main.ts'].join(
      String.fromCharCode(92),
    );
    expect(splitMiddle(windows)[1]).toBe(`${String.fromCharCode(92)}main.ts`);
  });

  it('keeps the last characters when there is no usable separator', () => {
    expect(splitMiddle('claude-sonnet-4-5-20250929-thinking-extended', 8)).toEqual([
      'claude-sonnet-4-5-20250929-thinking-',
      'extended',
    ]);
    const [head, tail] = splitMiddle(`a/${'x'.repeat(60)}`, 12);
    expect(tail).toHaveLength(12);
    expect(head + tail).toBe(`a/${'x'.repeat(60)}`);
  });
});
