import { AGENT_COLORS, type AgentColor } from '../../../shared/agents';
import { useStrings } from '../../lib/i18n';
import { type FaceChoice as Choice, FacePicker, type PickerColor } from '../motif/face/FacePicker';
import { agentColor } from './colors';
import { type AgentsStrings, agentsStrings } from './strings';

export { randomSeed } from '../motif/face/FacePicker';

/** An agent's character: its recipe (`<body>:<variation>`) and one of the agent colors. */
export type FaceChoice = Choice<AgentColor>;

export interface FaceChooserProps {
  readonly value: FaceChoice;
  readonly onChange: (value: FaceChoice) => void;
  /** The large character on the left; without it only the choices are drawn. */
  readonly preview?: boolean;
}

const COLOR_NAMES = {
  slate: 'colorSlate',
  red: 'colorRed',
  orange: 'colorOrange',
  amber: 'colorAmber',
  green: 'colorGreen',
  teal: 'colorTeal',
  blue: 'colorBlue',
  indigo: 'colorIndigo',
  violet: 'colorViolet',
  pink: 'colorPink',
} as const satisfies Record<AgentColor, keyof AgentsStrings>;

/** Chooses an agent's character: the motif's picker with the agent colors. */
export function FaceChooser({ value, onChange, preview = true }: FaceChooserProps) {
  const s = useStrings(agentsStrings);
  const colors: PickerColor<AgentColor>[] = AGENT_COLORS.map((name) => ({
    id: name,
    value: agentColor(name),
    label: s[COLOR_NAMES[name]],
  }));
  return <FacePicker value={value} colors={colors} onChange={onChange} preview={preview} />;
}
