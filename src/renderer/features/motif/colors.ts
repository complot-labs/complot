/**
 * The accent presets of the design language (docs/design.md §2.1), as the
 * colors an agent's face can take. `mono` has no color of its own: it follows
 * the ink of the current theme.
 */
export const FACE_COLORS = [
  { id: 'mono', value: undefined },
  { id: 'blue', value: '#4c8dff' },
  { id: 'violet', value: '#8f7cf7' },
  { id: 'green', value: '#3fcf8e' },
  { id: 'amber', value: '#f2a52b' },
  { id: 'coral', value: '#f26d4f' },
  { id: 'rose', value: '#ee5d8f' },
  { id: 'teal', value: '#2fc4bd' },
] as const;

export type FaceColorId = (typeof FACE_COLORS)[number]['id'];
