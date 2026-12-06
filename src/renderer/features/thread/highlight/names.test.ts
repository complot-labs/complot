import { describe, expect, it } from 'vitest';
import { languageLabel } from './names';

describe('the label of a code block', () => {
  it('writes a language by its name, never by its id', () => {
    expect(languageLabel('ts')).toBe('TypeScript');
    expect(languageLabel('TSX')).toBe('TSX');
    expect(languageLabel('py')).toBe('Python');
    expect(languageLabel('bash')).toBe('Shell');
    expect(languageLabel('yml')).toBe('YAML');
  });

  it('draws nothing for a language it does not know, or for none', () => {
    expect(languageLabel('')).toBe('');
    expect(languageLabel('text')).toBe('');
    expect(languageLabel('zig0')).toBe('');
    expect(languageLabel('constructor')).toBe('');
  });
});
