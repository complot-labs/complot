import { describe, expect, it } from 'vitest';
import { FILE_HUES } from './hues';
import { lookOf } from './icons';

describe('lookOf', () => {
  it('gives each family one hue, whatever the ending of it', () => {
    const cases: readonly (readonly [string, string, string])[] = [
      ['App.tsx', 'file-code', 'ts'],
      ['index.d.ts', 'file-code', 'ts'],
      ['build.config.mjs', 'file-code', 'js'],
      ['main.js', 'file-code', 'js'],
      ['theme.scss', 'file-code', 'style'],
      ['index.css', 'file-code', 'style'],
      ['index.html', 'file-code', 'markup'],
      ['Card.vue', 'file-code', 'markup'],
      ['package.json', 'braces', 'data'],
      ['config.yml', 'braces', 'data'],
      ['Manifest.toml', 'braces', 'data'],
      ['rows.csv', 'file-text', 'data'],
      ['schema.sql', 'database', 'data'],
      ['.gitignore', 'settings', 'data'],
      ['.editorconfig', 'settings', 'data'],
      ['.toolrc', 'settings', 'data'],
      ['README.md', 'file-text', 'doc'],
      ['notes.txt', 'file-text', 'doc'],
      ['LICENSE', 'file-text', 'doc'],
      ['logo.svg', 'image', 'media'],
      ['Shot.PNG', 'image', 'media'],
      ['intro.mp4', 'video', 'media'],
      ['chime.wav', 'audio-lines', 'media'],
      ['Sans.woff2', 'type', 'media'],
      ['build.sh', 'square-terminal', 'script'],
      ['setup.ps1', 'square-terminal', 'script'],
      ['tool.py', 'file-code', 'script'],
      ['main.rs', 'file-code', 'compiled'],
      ['server.go', 'file-code', 'compiled'],
      ['Main.java', 'file-code', 'compiled'],
      ['view.swift', 'file-code', 'compiled'],
    ];
    for (const [name, glyph, hue] of cases) {
      expect(lookOf(name), name).toEqual({ glyph, hue });
    }
  });

  it('keeps secrets, lock files and archives quiet', () => {
    expect(lookOf('.env')).toEqual({ glyph: 'key', hue: null });
    expect(lookOf('.env.local')).toEqual({ glyph: 'key', hue: null });
    expect(lookOf('deps.lock')).toEqual({ glyph: 'braces', hue: null });
    expect(lookOf('Manifest.lock')).toEqual({ glyph: 'braces', hue: null });
    expect(lookOf('tool-lock.json')).toEqual({ glyph: 'braces', hue: null });
    expect(lookOf('tool-lock.yaml')).toEqual({ glyph: 'braces', hue: null });
    expect(lookOf('release.zip')).toEqual({ glyph: 'archive', hue: null });
  });

  it('keeps what git ignores quiet, with the glyph of its kind', () => {
    expect(lookOf('out.js', true)).toEqual({ glyph: 'file-code', hue: null });
    expect(lookOf('debug.log', true)).toEqual({ glyph: 'file-text', hue: null });
    expect(lookOf('.env', true)).toEqual({ glyph: 'key', hue: null });
  });

  it('draws what it does not know as a plain sheet, without a hue', () => {
    for (const name of ['data.bin', 'Makefile', 'archive.', '.DS_Store', 'noending', 'x.unknown']) {
      expect(lookOf(name), name).toEqual({ glyph: 'file', hue: null });
    }
  });

  it('uses every family', () => {
    const used = new Set(
      ['a.ts', 'a.js', 'a.css', 'a.html', 'a.json', 'a.md', 'a.png', 'a.sh', 'a.rs'].map(
        (name) => lookOf(name).hue,
      ),
    );
    expect([...used].sort()).toEqual([...FILE_HUES].sort());
  });
});
