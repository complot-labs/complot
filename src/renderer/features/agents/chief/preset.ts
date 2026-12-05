import { BLANK_PRESET, type CreatePreset } from '../store';
import type { ChiefStrings } from './strings';

/** What the create dialog starts from when it makes the chief of staff. */
export function chiefPreset(s: ChiefStrings): CreatePreset {
  return {
    ...BLANK_PRESET,
    chief: true,
    name: s.chiefDefaultName,
    face: { seed: 'star:complot-chief', color: 'amber' },
  };
}
