import { describe, expect, it } from 'vitest';
import { MARKS } from './marks';

const sources = import.meta.glob<string>('./svg/*.svg', {
  query: '?raw',
  import: 'default',
  eager: true,
});

describe('provider marks', () => {
  it('carry exactly the path data of the source files', () => {
    expect(Object.keys(sources)).toHaveLength(Object.keys(MARKS).length);
    for (const [id, shape] of Object.entries(MARKS)) {
      const svg = sources[`./svg/${id}.svg`] ?? '';
      const source = [...svg.matchAll(/ d="([^"]+)"/g)].map((match) => match[1]);
      expect(source.length, id).toBeGreaterThan(0);
      expect(
        shape.paths.map((path) => path.d),
        id,
      ).toEqual(source);
    }
  });
});
