import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * One mark size per kind of place: a tool's mark in a row, a menu, a rail, a heading or a
 * control is 14 px inside its 16 px slot (design §3). Where the tools themselves are what is
 * chosen from (the Terminals view, design §5.14), a mark is a picture: 26 px on the empty screen,
 * 22 in an empty place. Only the dev gallery shows other sizes, as specimens.
 */
const renderer = join(dirname(fileURLToPath(import.meta.url)), '..', 'renderer');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name: string) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'dev' ? [] : sources(path);
    return /\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) ? [path] : [];
  });
}

/** The one place that shows them large. */
const CHOOSER = /[\\/]features[\\/]desk[\\/]ToolGrid\.tsx$/;

describe('a tool mark in the app', () => {
  it('is 14 px everywhere outside the dev gallery', () => {
    const settings = readFileSync(
      join(renderer, 'features', 'settings', 'pages', 'accounts-model.ts'),
      'utf8',
    );
    expect(settings).toMatch(/export const MARK = 14;/);
    const odd: string[] = [];
    for (const file of sources(renderer)) {
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(/<ProviderMark\b[^>]*?\bsize=\{([^}]+)\}/g)) {
        if (match[1] !== '14' && match[1] !== 'MARK' && !CHOOSER.test(file)) {
          odd.push(`${relative(renderer, file).split(sep).join('/')}: size={${match[1]}}`);
        }
      }
    }
    expect(odd).toEqual([]);
  });

  it('draws 14 px in a 16 px slot when no size is given', () => {
    const text = readFileSync(join(renderer, 'assets', 'marks', 'ProviderMark.tsx'), 'utf8');
    expect(text).toMatch(/size = 14\b/);
    expect(text).toMatch(/'--mark-slot': `\$\{size \+ 2\}px`/);
  });
});
