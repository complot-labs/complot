import { SECTIONS } from '../../../shared/workspace';
import { useStrings } from '../../lib/i18n';
import { useSetting } from '../../lib/settings';
import { Segmented } from '../../ui/Segmented';
import { showSection } from './state';
import { shellStrings } from './strings';

/** Code | Agents: a two-segment pill whose thumb slides. Switching swaps the whole workspace. */
export function SectionSwitch() {
  const s = useStrings(shellStrings);
  const active = useSetting('workspace.section');
  return (
    <Segmented
      semantics="tabs"
      shape="pill"
      className="ui-glass"
      label={s.sections}
      value={active}
      onValueChange={showSection}
      options={SECTIONS.map((section) => ({
        value: section,
        label: s[section],
        id: `section-tab-${section}`,
        controls: `section-${section}`,
      }))}
    />
  );
}
