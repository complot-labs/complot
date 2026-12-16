import { describe, expect, it } from 'vitest';
import { handoffOf } from './handoff';

describe('a hand-off brief', () => {
  it('is known by its opening, in each language, with the tool it came from', () => {
    expect(
      handoffOf(
        'This conversation continues here from OpenCode. Below is where it stands, in this same folder.\n\n## The task\n\na',
      ),
    ).toEqual({ from: 'OpenCode' });
    expect(
      handoffOf(
        'I am taking over a task from Claude Code, which stopped on its plan limit. Continue the work in this folder.',
      ),
    ).toEqual({ from: 'Claude Code' });
    expect(
      handoffOf(
        'Esta conversación sigue aquí desde Codex. Abajo está dónde quedó, en esta misma carpeta.',
      ),
    ).toEqual({ from: 'Codex' });
  });

  it('is never what the person wrote', () => {
    expect(handoffOf('This conversation continues here, right?')).toBeNull();
    expect(handoffOf('## The task\n\nFix the build')).toBeNull();
    expect(handoffOf('')).toBeNull();
  });
});
