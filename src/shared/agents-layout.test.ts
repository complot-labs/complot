import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Text columns share a left edge. A settings card's rows start 16 px in (the kit's
 * `.ui-settings-row`); a box the Agents section puts in such a card beside those rows (a
 * block of the details panel, a line of the Apps page) has to start on the same edge, or the
 * card shows two columns of text a few pixels apart.
 */
const here = dirname(fileURLToPath(import.meta.url));
const renderer = join(here, '..', 'renderer');
const sheet = readFileSync(join(renderer, 'features', 'agents', 'agents.css'), 'utf8');
const kit = readFileSync(join(renderer, 'styles', 'ui', 'lists.css'), 'utf8');

/** The boxes that stand in a settings card next to the kit's rows. */
const BOXES = [
  '.ag-detail-block',
  '.ag-folder',
  '.ag-danger',
  '.ag-apps-note',
  '.ag-app',
  '.ag-app-add',
];

/** The left padding a rule gives, as written (`padding` in one to four parts). */
function leftPadding(css: string, selector: string): string | null {
  const at = css.indexOf(`\n  ${selector} {`);
  if (at < 0) return null;
  const body = css.slice(at, css.indexOf('}', at));
  const found = /\n\s*padding:\s*([^;]+);/.exec(body);
  if (found === null || found[1] === undefined) return null;
  const parts = found[1].trim().split(/\s+/);
  return parts[3] ?? parts[1] ?? parts[0] ?? null;
}

describe('a box in a settings card', () => {
  const edge = leftPadding(kit, '.ui-settings-row');

  it('starts on the left edge of the rows beside it', () => {
    expect(edge).toBe('var(--space-16)');
    expect(BOXES.map((box) => `${box}: ${leftPadding(sheet, box)}`)).toEqual(
      BOXES.map((box) => `${box}: ${edge}`),
    );
  });

  it('can fail: a box 12 px in is off the edge', () => {
    const off = '\n  .ag-app {\n    padding: var(--space-8) var(--space-12);\n  }\n';
    expect(leftPadding(off, '.ag-app')).not.toBe(edge);
    expect(leftPadding('\n  .a {\n    padding: var(--space-4);\n  }\n', '.a')).toBe(
      'var(--space-4)',
    );
    expect(leftPadding(sheet, '.ag-no-such-box')).toBeNull();
  });
});
