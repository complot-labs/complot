import { describe, expect, it } from 'vitest';
import { guardFields, guardText, isGuarded } from './guard';

const rules = (text: string): string[] => guardText(text).map((finding) => finding.rule);

describe('design guard', () => {
  it('finds color literals', () => {
    expect(rules('<div className="bg-[#fff]" />')).toEqual(['color']);
    expect(rules("const c = '#1a2B3c';")).toEqual(['color']);
    expect(rules('color: rgba(0, 0, 0, 0.5);')).toEqual(['color']);
    expect(rules("style={{ background: 'oklch(0.7 0.1 200)' }}")).toEqual(['color']);
  });

  it('leaves routes, anchors and tokens alone', () => {
    expect(rules("window.location.assign('#/dev/gallery');")).toEqual([]);
    expect(rules('<a href="#/dev/gallery/type">')).toEqual([]);
    expect(rules("style={{ background: 'var(--bg-surface)' }}")).toEqual([]);
    expect(rules('className="bg-surface text-ink-3 rounded-md duration-2"')).toEqual([]);
    expect(rules("const label = '6 steps · 1m 12s';")).toEqual([]);
  });

  it('finds radii written by hand', () => {
    expect(rules('className="rounded-[5px]"')).toEqual(['radius']);
    expect(rules('className="rounded-t-[5px]"')).toEqual(['radius']);
    expect(rules('style={{ borderRadius: 6 }}')).toEqual(['radius']);
    expect(rules("style={{ borderRadius: '6px' }}")).toEqual(['radius']);
    expect(rules('border-radius: 4px;')).toEqual(['radius']);
    expect(rules("style={{ borderRadius: 'var(--r-md)' }}")).toEqual([]);
  });

  it('finds durations written by hand', () => {
    expect(rules('className="duration-150"')).toEqual(['duration']);
    expect(rules('className="delay-[75ms]"')).toEqual(['duration']);
    expect(rules("style={{ transition: 'opacity 150ms ease' }}")).toEqual(['duration']);
    expect(rules('transition: opacity .2s;')).toEqual(['duration']);
    expect(rules('element.animate(frames, { duration: 200 });')).toEqual(['duration']);
    expect(rules("style={{ transition: 'opacity var(--dur-2) var(--ease-out)' }}")).toEqual([]);
    expect(rules('element.animate(frames, { duration: tokenMs("--dur-slide") });')).toEqual([]);
  });

  it('accepts a line that says why', () => {
    expect(
      rules("const hex = '#4c8dff'; // design-guard: allow a placeholder the person types over"),
    ).toEqual([]);
    expect(
      rules("// design-guard: allow the swatch shows a stored color\nconst hex = '#4c8dff';"),
    ).toEqual([]);
  });

  it('reads renderer code outside the token source', () => {
    expect(isGuarded('src/renderer/ui/Button.tsx')).toBe(true);
    expect(isGuarded('src/renderer/features/shell/Shell.tsx')).toBe(true);
    expect(isGuarded('src/renderer/styles/tokens.css')).toBe(false);
    expect(isGuarded('src/renderer/ui/Button.test.ts')).toBe(false);
    expect(isGuarded('src/host/main.ts')).toBe(false);
  });

  it('finds a find field drawn by hand', () => {
    const fields = (text: string): string[] => guardFields(text).map((finding) => finding.rule);
    const NL = String.fromCharCode(10);
    // The glyph without the capsule: a second style of find field.
    expect(
      fields(['<Input', '  size={28}', '  icon="search"', '  placeholder="Find"', '/>'].join(NL)),
    ).toEqual(['field']);
    // The capsule at another height.
    expect(fields('<Input icon="search" type="search" />')).toEqual(['field']);
    expect(fields('<Input size={32} icon="search" type="search" />')).toEqual(['field']);
    expect(fields('<Input type="search" size={28} />')).toEqual(['field']);
    // The same drawing as the kit's, and the kit's own.
    expect(fields('<Input size={28} icon="search" type="search" />')).toEqual([]);
    expect(
      fields('<SearchField placeholder="Find" onChange={(e) => set(e.target.value)} />'),
    ).toEqual([]);
    // Other fields and other controls with the glyph are not find fields.
    expect(fields('<Input icon="git-branch" size={32} />')).toEqual([]);
    expect(fields('<IconButton icon="search" label="Find" />')).toEqual([]);
    expect(guardFields(['const a = 1;', '<Input', '  icon="search"', '/>'].join(NL))[0]?.line).toBe(
      2,
    );
  });
});
