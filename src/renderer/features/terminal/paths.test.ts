import { describe, expect, it } from 'vitest';
import { findPathCandidates } from './paths';

const texts = (line: string) => findPathCandidates(line).map((candidate) => candidate.text);

describe('file paths in terminal output', () => {
  it('finds absolute, relative and bare paths with their positions', () => {
    expect(texts('error at C:\\work\\app\\src\\main.ts:12:4: unexpected token')).toEqual([
      'C:\\work\\app\\src\\main.ts:12:4',
    ]);
    expect(texts('  src/lib/util.ts:3  and ./notes/todo.md, ..\\x\\y.cs(10,5).')).toEqual([
      'src/lib/util.ts:3',
      './notes/todo.md',
      '..\\x\\y.cs(10,5)',
    ]);
    expect(texts('Compiled app.tsx:14 and package.json')).toEqual(['app.tsx:14', 'package.json']);
    expect(texts('\\\\server\\share\\report.txt')).toEqual(['\\\\server\\share\\report.txt']);
  });

  it('leaves addresses and plain words alone', () => {
    expect(texts('open http://localhost:5173/src/app.ts now')).toEqual([]);
    expect(texts('done in 1.2s, nothing to do')).toEqual([]);
    expect(texts('version 10.0.26300')).toEqual([]);
  });

  it('reports where each candidate sits', () => {
    const line = 'x src/a.ts:1 y';
    const [candidate] = findPathCandidates(line);
    expect(candidate).toEqual({ start: 2, end: 12, text: 'src/a.ts:1' });
    expect(line.slice(candidate?.start, candidate?.end)).toBe('src/a.ts:1');
  });
});
