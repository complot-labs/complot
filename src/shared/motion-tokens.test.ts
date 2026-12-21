import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MOTION } from '../renderer/styles/motion';

/**
 * The scripts read their durations from `MOTION`, not from the computed style: this holds the
 * two in step, and holds the section switch to what it may touch.
 */
const read = (file: string): string =>
  readFileSync(join(import.meta.dirname, '../renderer/styles', file), 'utf8');

const tokens = read('tokens.css');

/** The milliseconds a duration token has in the first rule that sets it (the default one). */
function token(name: string): number {
  const value = new RegExp(`^\\s*${name}:\\s*([^;]+);`, 'm').exec(tokens)?.[1]?.trim() ?? '';
  const other = /^var\((--[a-z0-9-]+)\)$/.exec(value)?.[1];
  return other === undefined ? Number.parseFloat(value) : token(other);
}

describe('durations the scripts keep', () => {
  it('are the ones of the tokens', () => {
    expect(MOTION.slide).toBe(token('--dur-slide'));
    expect(MOTION.swap).toBe(token('--dur-swap'));
    expect(MOTION.toastExit).toBe(token('--dur-toast-exit'));
    expect(MOTION.wordFade).toBe(token('--dur-2'));
  });

  it('go to nothing under the keyboard, which `slideMs` and `swapMs` say without reading it', () => {
    const byKey = /:root\[data-input="key"\]\s*\{([^}]*)\}/.exec(tokens)?.[1] ?? '';
    expect(byKey).toContain('--dur-slide: 0ms;');
    expect(byKey).toContain('--dur-swap: 0ms;');
  });
});

describe('a change of section', () => {
  const shell = read('shell.css');
  const crossing = [...shell.matchAll(/([^{}]*\[data-cross[^{}]*)\{([^{}]*)\}/g)];

  it('sets nothing inherited on what it moves: that restyles every element of both sections', () => {
    expect(crossing.length).toBeGreaterThan(4);
    for (const [, , body = ''] of crossing) {
      expect(body).not.toMatch(/(^|[\s;])(pointer-events|color|cursor|--[a-z-]+)\s*:/);
    }
  });

  it('puts the other one away with its boxes', () => {
    const away = /\.shell-section\[hidden\] > [^{]*\{([^}]*)\}/.exec(shell)?.[1] ?? '';
    expect(away).toContain('content-visibility: hidden');
    expect(read('base.css')).toMatch(
      /\.shell-section\[hidden\] \{[^}]*display: contents !important/,
    );
  });
});
