/**
 * The chief of staff in the title bar, whatever the section: its character
 * with its live state, the team in one line on hover, and its conversation
 * one click away; a dot when something waits, only off the Agents section.
 * Drawn only while a chief exists.
 */
import { useEffect } from 'react';
import { useStrings } from '../../../lib/i18n';
import { IconButton } from '../../../ui/IconButton';
import { Face } from '../../motif/face/Face';
import { shell, useSectionVisible } from '../../shell';
import { agentColor } from '../colors';
import '../goals/goals.css';
import '../goals/StartedBy';
import { useThreadsAtWork } from '../goals/store';
import { faceStateOf } from '../model';
import { wirePresence } from '../presence/store';
import { selectAgent, useAgents, wireAgents } from '../store';
import { chiefOf, useTeam, wireTeam } from '../team';
import { teamWords } from './ChiefTile';
import './chief.css';
import { chiefStrings } from './strings';

export function ChiefPresence() {
  const s = useStrings(chiefStrings);
  const state = useAgents();
  const team = useTeam();
  // The title bar shows it in the Code section too, where nothing else reads the agents.
  useEffect(() => {
    wireAgents();
    wireTeam();
    wirePresence();
  }, []);
  // Where the Agents section is on screen, its tile and rows say what waits: no mark here too.
  const agentsShown = useSectionVisible('agents');
  const threads = useThreadsAtWork();
  const chief = chiefOf(state);
  if (chief === null) return null;
  const status = state.statuses[chief.id];
  const words = teamWords(state, team, s, { threads });
  return (
    <IconButton
      className="ch-presence ui-glass"
      label={s.teamLine(chief.name, words.line)}
      data-presence={chief.id}
      data-state={status?.state ?? 'idle'}
      data-needs={words.needsYou > 0 && !agentsShown ? '' : undefined}
      onClick={() => {
        shell.showSection('agents');
        selectAgent(chief.id);
      }}
    >
      <Face
        seed={chief.faceSeed}
        color={agentColor(chief.color)}
        size={20}
        state={faceStateOf(status)}
      />
      {words.needsYou > 0 && !agentsShown && (
        <span className="ch-presence-dot" aria-hidden="true" />
      )}
    </IconButton>
  );
}
