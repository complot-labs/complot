/**
 * The chief of staff's team, in its details: how it gets a new agent. It
 * creates it itself, or asks first (a card the person accepts). Where its
 * permission asks nothing it never asks, so the choice is not drawn: one line
 * says why, in the permission's own words.
 */
import type { Agent } from '../../../../shared/agents';
import { useStrings } from '../../../lib/i18n';
import { setSetting, useSetting } from '../../../lib/settings';
import { Segmented } from '../../../ui/Segmented';
import { SettingsCard, SettingsRow } from '../../../ui/Settings';
import { fail } from '../actions';
import { useLevel } from '../level';
import { chiefStrings } from './strings';

export function NewAgentsSection({ agent }: { readonly agent: Agent }) {
  const s = useStrings(chiefStrings);
  const creates = useSetting('agents.chiefCreates');
  // At the top level ("Asks nothing") it never asks: the choice does not apply.
  const free = useLevel(agent) === 'free';
  return (
    <SettingsCard label={s.teamSection}>
      {free ? (
        <p className="ag-detail-note" data-field="new-agents-free">
          {s.newAgentsFree}
        </p>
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
