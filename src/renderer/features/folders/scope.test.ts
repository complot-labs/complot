import { describe, expect, it } from 'vitest';
import { askedPath, isUnder, lastName } from './scope';

describe('what a name alone means', () => {
  const base = 'C:\\data\\worktrees\\work-aad61b';
  const project = { name: 'Shop app', path: 'C:\\dev\\shop-app' };

  it('is the folder itself by its own name, its project’s name or that project’s folder', () => {
    expect(askedPath(base, 'work-aad61b', null)).toBe('.');
    expect(askedPath(base, 'Shop app', project)).toBe('.');
    expect(askedPath(base, 'shop-app', project)).toBe('.');
  });

  it('is asked as written otherwise', () => {
    expect(askedPath(base, 'src', project)).toBe('src');
    expect(askedPath(base, 'shop-app', null)).toBe('shop-app');
    // A name is spelled exactly.
    expect(askedPath(base, 'Shop-App', project)).toBe('Shop-App');
    // A path is never a name, whatever its last part.
    expect(askedPath(base, 'apps/shop-app', project)).toBe('apps/shop-app');
    expect(askedPath(base, 'work-aad61b/', null)).toBe('work-aad61b/');
  });
});

describe('paths', () => {
  it('knows a folder inside another the way Windows does', () => {
    expect(isUnder('C:\\work\\app', 'C:\\work\\app')).toBe(true);
    expect(isUnder('C:\\work\\app', 'c:/Work/App/src/renderer')).toBe(true);
    expect(isUnder('C:\\work\\app\\', 'C:\\work\\app\\docs')).toBe(true);
    expect(isUnder('C:\\work\\app', 'C:\\work\\app2')).toBe(false);
    expect(isUnder('C:\\work\\app', 'C:\\work')).toBe(false);
    expect(isUnder('C:\\work\\app', 'D:\\work\\app\\src')).toBe(false);
  });

  it('reads the last name of a path', () => {
    expect(lastName('C:\\work\\app')).toBe('app');
    expect(lastName('C:/work/app/')).toBe('app');
    expect(lastName('src')).toBe('src');
  });
});
