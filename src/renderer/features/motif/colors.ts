/**
 * The accent presets of the design language (docs/design.md §2.1), as the
 * colors an agent's face can take. `mono` has no color of its own: it follows
 * the ink of the current theme.
 */
import { ACCENT_COLORS } from '../../styles/accents';

export const FACE_COLORS = [
  { id: 'mono', value: undefined },
  { id: 'blue', value: ACCENT_COLORS.blue },
  { id: 'violet', value: ACCENT_COLORS.violet },
  { id: 'green', value: ACCENT_COLORS.green },
  { id: 'amber', value: ACCENT_COLORS.amber },
  { id: 'coral', value: ACCENT_COLORS.coral },
  { id: 'rose', value: ACCENT_COLORS.rose },
  { id: 'teal', value: ACCENT_COLORS.teal },
] as const;

export type FaceColorId = (typeof FACE_COLORS)[number]['id'];

/** The ten colors an agent's character can take, as the tokens that draw them (styles/tokens.css). */
export const CHARACTER_COLORS = [
  'slate',
  'red',
  'orange',
  'amber',
  'green',
  'teal',
  'blue',
  'indigo',
  'violet',
  'pink',
] as const;
export type CharacterColor = (typeof CHARACTER_COLORS)[number];

export function characterColor(color: CharacterColor): string {
  return `var(--agent-${color})`;
}
