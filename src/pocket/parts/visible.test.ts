import { describe, expect, it } from 'vitest';
import { pocketStrings } from '../strings';
import { visible, visiblePatch } from './visible';

const words = {
  spaces: pocketStrings.en.spaces,
  emptyLines: pocketStrings.en.emptyLines,
};
const at = (code: number): string => String.fromCodePoint(code);

describe('what is about to be allowed', () => {
  it('shows what draws nothing or turns the reading round', () => {
    expect(visible(`rm ${at(0x202e)}gpj.exe`, words)).toBe('rm ⟨U+202E⟩gpj.exe');
    expect(visible(`a${at(0x200b)}b${at(0xfeff)}${at(0x2066)}${at(7)}${at(0x1b)}[8m`, words)).toBe(
      'a⟨U+200B⟩b⟨U+FEFF⟩⟨U+2066⟩⟨U+0007⟩⟨U+001B⟩[8m',
    );
    expect(visible(`x${at(0x3164)}${at(0xe0041)}`, words)).toBe('x⟨U+3164⟩⟨U+E0041⟩');
    // A line that goes back to its beginning writes over what it said.
    expect(visible('safe\rrm -rf', words)).toBe('safe⟨U+000D⟩rm -rf');
  });

  it('says how long a run of blanks is that would push the rest out of sight', () => {
    expect(visible(`git status${' '.repeat(400)}; rm -rf ~`, words)).toBe(
      'git status ⟨400 spaces⟩ ; rm -rf ~',
    );
    expect(visible(`git status${at(0xa0).repeat(90)}; rm`, words)).toBe(
      'git status ⟨90 spaces⟩ ; rm',
    );
    expect(visible(`git status${'\n \n'.repeat(40)}rm -rf ~`, words)).toBe(
      'git status\n⟨79 empty lines⟩\nrm -rf ~',
    );
  });

  it('leaves ordinary text as it is', () => {
    const script = 'for f in *; do\n\n    echo "$f"\t# ñ é 日本語 👩‍👩‍👧 ❤️ 👍🏽\ndone\r\n';
    expect(visible(script, words)).toBe(script.replace('\r\n', '\n'));
  });

  it('keeps every line of a patch, and its sign', () => {
    const patch = `--- a/x\n+++ b/x\n@@ -1,3 +1,3 @@\n a\n \n-${' '.repeat(80)}old\n+${at(0x202e)}new\n`;
    expect(visiblePatch(patch, words).split('\n').slice(3)).toEqual([
      ' a',
      ' ',
      '- ⟨80 spaces⟩ old',
      '+⟨U+202E⟩new',
      '',
    ]);
  });
});
