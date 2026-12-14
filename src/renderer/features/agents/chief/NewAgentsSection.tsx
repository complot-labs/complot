/**
 * The chief of staff's team, in its details: how it gets a new agent. It
 * creates it itself, or asks first (a card the person accepts). Where its
 * permission asks nothing it never asks, so the choice is not drawn: one line
 * names that level, in the level's own name, and leads to it.
 */
import type { Agent } from '../../../../shared/agents';
import { useStrings } from '../../../lib/i18n';
import { setSetting, useSetting } from '../../../lib/settings';
import { Button } from '../../../ui/Button';
import { Segmented } from '../../../ui/Segmented';
import { SettingsCard, SettingsRow } from '../../../ui/Settings';
import { fail } from '../actions';
import { useLevel } from '../level';
import { focusDetails } from '../store';
import { agentsStrings } from '../strings';
import { chiefStrings } from './strings';

export function NewAgentsSection({ agent }: { readonly agent: Agent }) {
  const s = useStrings(chiefStrings);
  const a = useStrings(agentsStrings);
  const creates = useSetting('agents.chiefCreates');
  // At the top level ("Asks nothing") it never asks: the choice does not apply.
  const free = useLevel(agent) === 'free';
  return (
    <SettingsCard label={s.teamSection}>
      {free ? (
        // The same row, its control replaced by the way to the level that decides it.
        <SettingsRow label={s.newAgents} helper={s.newAgentsFree(a.modeFree)}>
          <span className="ch-free" data-field="new-agents-free">
            <Button
              size={28}
              data-action="to-permission"
              onClick={() => focusDetails('permission')}
            >
              {a.permission}
            </Button>
          </span>
        </SettingsRow>
      ) : (
        <SettingsRow label={s.newAgents}>
          <Segmented
            label={s.newAgents}
            value={creates}
            onValueChange={(next) => void setSetting('agents.chiefCreates', next).catch(fail)}
            options={[
              { value: 'itself', label: s.newAgentsItself },
              { value: 'ask', label: s.newAgentsAsk },
            ]}
          />
        </SettingsRow>
      )}
    </SettingsCard>
  );
}
