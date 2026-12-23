import { Icon, type IconName } from '../../renderer/ui/Icon';
import type { SessionControl } from '../../shared/sessions';
import { Mark } from '../parts/bits';
import { Pick } from '../parts/Pick';
import { offered } from './send';

const ICON: Readonly<Record<SessionControl['role'], IconName>> = {
  model: 'sparkles',
  effort: 'gauge',
  access: 'shield',
  other: 'sliders',
};

/** What a message is sent with: the model, how hard it thinks, how much it asks. */
export function ControlChips({
  tool,
  controls,
  onPick,
}: {
  /** Its mark stands on the model; null: something beside it says the tool. */
  readonly tool: string | null;
  readonly controls: readonly SessionControl[];
  readonly onPick: (controlId: string, value: string) => void;
}) {
  return controls
    .filter((control) => control.options.length > 0)
    .map((control) => {
      const now = control.options.find((option) => option.id === control.value);
      return (
        <Pick
          key={control.id}
          label={control.label}
          icon={
            control.role === 'model' && tool !== null ? (
              <Mark tool={tool} size={14} />
            ) : (
              <Icon name={ICON[control.role]} size={14} />
            )
          }
          now={now?.label ?? control.value}
          value={control.value}
          options={offered(control)}
          onPick={(value) => onPick(control.id, value)}
        />
      );
    });
}
