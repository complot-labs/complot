import { expect, it } from 'vitest';
import type { ThreadWorkspace } from '../../../shared/code';
import { pullOnLine } from './pull-news';

it('a pull request is not ready on the line of a thread that holds changes it lacks', () => {
  const holds = (files: number) =>
    ({ changes: files === 0 ? null : { files, added: 1, removed: 0 } }) as ThreadWorkspace;
  expect(pullOnLine('ready', holds(0))).toBe('ready');
  expect(pullOnLine('ready', holds(2))).toBe('open');
  expect(pullOnLine('failed', holds(2))).toBe('failed');
  expect(pullOnLine(undefined, holds(2))).toBeUndefined();
});
