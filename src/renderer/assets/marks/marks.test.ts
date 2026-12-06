import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MARKS, type MarkNode } from './marks';
import { ProviderMark } from './ProviderMark';

const sources = import.meta.glob<string>('./svg/*.svg', {
  query: '?raw',
  import: 'default',
  eager: true,
});

interface Element {
  readonly tag: string;
  readonly attrs: Readonly<Record<string, string>>;
}

/** The elements of a file in document order, the root left out, with their attributes as written. */
function elementsOf(svg: string): { root: Element; inner: Element[] } {
  const found = [...svg.matchAll(/<([A-Za-z][\w-]*)((?:\s+[\w:-]+="[^"]*")*)\s*\/?>/g)].map(
    (match) => ({
      tag: match[1] ?? '',
      attrs: Object.fromEntries(
        [...(match[2] ?? '').matchAll(/([\w:-]+)="([^"]*)"/g)].map((pair) => [pair[1], pair[2]]),
      ) as Record<string, string>,
    }),
  );
  const [root, ...inner] = found;
  if (root === undefined) throw new Error('no element');
  return { root, inner };
}

/** The generated tree in document order. */
function flatten(nodes: readonly MarkNode[]): Element[] {
  return nodes.flatMap((node) => [
    { tag: node.tag, attrs: node.attrs },
    ...flatten(node.children ?? []),
  ]);
}

describe('provider marks', () => {
  it('carry every element and attribute of the source files, the path data byte for byte', () => {
    expect(Object.keys(sources)).toHaveLength(Object.keys(MARKS).length);
    for (const [id, shape] of Object.entries(MARKS)) {
      const { inner } = elementsOf(sources[`./svg/${id}.svg`] ?? '');
      const made = flatten(shape.nodes);
      expect(
        made.map((element) => element.tag),
        id,
      ).toEqual(inner.map((element) => element.tag));
      inner.forEach((source, index) => {
        const ours = made[index]?.attrs ?? {};
        expect(Object.keys(ours), `${id} #${index}`).toEqual(Object.keys(source.attrs));
        for (const [key, value] of Object.entries(source.attrs)) {
          const mine = ours[key] ?? '';
          if (mine.startsWith('var(')) continue; // a color: held by the next case
          expect(mine, `${id} #${index} ${key}`).toBe(value);
        }
      });
      expect(made.filter((element) => 'd' in element.attrs).length, id).toBeGreaterThan(0);
    }
  });

  it('keep a color only where the file has one, always as the token that holds it', () => {
    for (const [id, shape] of Object.entries(MARKS)) {
      const { root, inner } = elementsOf(sources[`./svg/${id}.svg`] ?? '');
      const made = flatten(shape.nodes);
      // One color: the file's own root says so.
      expect(shape.colors, id).toBe(root.attrs.fill === 'currentColor' ? 'one' : 'own');
      inner.forEach((source, index) => {
        const ours = made[index]?.attrs ?? {};
        for (const key of ['fill', 'fill-opacity'] as const) {
          const value = ours[key];
          expect(value === undefined, `${id} #${index} ${key}`).toBe(
            source.attrs[key] === undefined,
          );
          // A color of the file is never written here as a value: the token holds it.
          if (key === 'fill' && (source.attrs.fill ?? '').startsWith('#')) {
            expect(value, `${id} #${index}`).toMatch(/^var\(--mark-[\w-]+\)$/);
          }
        }
      });
    }
  });

  it('draw a one-color mark in the token of its maker’s color, never the text ink', () => {
    for (const [id, shape] of Object.entries(MARKS)) {
      const html = renderToStaticMarkup(createElement(ProviderMark, { id }));
      if (shape.colors === 'one') expect(html, id).toContain(`color:var(--mark-${id})`);
      else expect(html, id).not.toContain('color:');
    }
  });

  it('give every instance its own ids, and point every reference inside the same instance', () => {
    const html = renderToStaticMarkup(
      createElement(
        'div',
        null,
        createElement(ProviderMark, { id: 'antigravity' }),
        createElement(ProviderMark, { id: 'antigravity', size: 20 }),
      ),
    );
    const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((match) => match[1] ?? '');
    expect(ids.length).toBeGreaterThan(2);
    expect(new Set(ids).size).toBe(ids.length);
    const references = [...html.matchAll(/url\(#([^)]+)\)/g)].map((match) => match[1] ?? '');
    expect(references.length).toBeGreaterThan(0);
    for (const reference of references) expect(ids).toContain(reference);
    // The two instances share nothing.
    const [first = '', second = ''] = html.split('<span').slice(1);
    const own = (part: string) =>
      new Set([...part.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]));
    for (const id of own(first)) expect(own(second).has(id)).toBe(false);
  });

  it('draw an unknown tool with the generic glyph', () => {
    const html = renderToStaticMarkup(createElement(ProviderMark, { id: 'another-tool' }));
    expect(html).toContain('data-mark="generic"');
  });
});
