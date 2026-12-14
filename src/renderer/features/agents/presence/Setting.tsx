/**
 * When the chief speaks first, in its details: on a return with news (and the
 * first time each day), only once a day, or never; and the one thing it can
 * do, shown each day in the first days.
 */
import type { SpeaksFirst } from '../../../../shared/presence';
import { useStrings } from '../../../lib/i18n';
import { setSetting, useSetting } from '../../../lib/settings';
import { RadioGroup } from '../../../ui/RadioGroup';
import { SettingsCard, SettingsRow } from '../../../ui/Settings';
import { Switch } from '../../../ui/Switch';
import { fail } from '../actions';
import { presenceStrings } from './strings';

/** The most greetings a day, as the host holds it (`CEILING` in `src/host/agents/greetings.ts`). */
const CEILING = 4;

export function PresenceSection() {
  const s = useStrings(presenceStrings);
  const speaks = useSetting('presence.speaksFirst');
  const tip = useSetting('presence.dailyTip');
  return (
    <SettingsCard>
      <SettingsRow
        label={s.speaksFirst}
        layout="stack"
        helper={
          speaks === 'back'
            ? s.speaksHelperBack(CEILING)
            : speaks === 'daily'
              ? s.speaksHelperDaily
              : undefined
        }
      >
        {/* Three choices whose words are sentences: listed, they fit the narrowest details. */}
        <RadioGroup<SpeaksFirst>
          label={s.speaksFirst}
          value={speaks}
          onValueChange={(next) => void setSetting('presence.speaksFirst', next).catch(fail)}
          options={[
            { value: 'back', label: s.speaksBack },
            { value: 'daily', label: s.speaksDaily },
            { value: 'never', label: s.speaksNever },
          ]}
        />
      </SettingsRow>
      {speaks !== 'never' && (
        <SettingsRow label={s.dailyTip}>
          {(labelId) => (
            <Switch
              labelledBy={labelId}
              checked={tip}
              onCheckedChange={(on) => void setSetting('presence.dailyTip', on).catch(fail)}
            />
          )}
        </SettingsRow>
      )}
    </SettingsCard>
  );
}
