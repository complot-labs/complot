import type { ControlOption, ProviderId, SessionControl } from '../../../shared/sessions';
import { valueGlyphs } from '../../../shared/wording';
import { Select } from '../../ui';

/** What something new can start with: not a value that asks nothing, not a mode of its thread. */
export function offered(control: SessionControl): readonly ControlOption[] {
  return control.options.filter(
    (option) =>
      option.unavailable === null && option.risk !== 'unrestricted' && option.mode !== true,
  );
}

export interface ControlSelectProps {
  readonly providerId: ProviderId;
  readonly control: SessionControl;
  readonly labelId: string;
  readonly onPick: (value: string) => void;
}

/** One of a tool's own controls as a default: its values by the tool's own names and glyphs. */
export function ControlSelect({ providerId, control, labelId, onPick }: ControlSelectProps) {
  const options = offered(control);
  // The same glyph the composer's menu draws beside that value; none where it has none.
  const glyphs = valueGlyphs(providerId, control);
  return (
    <Select
      labelledBy={labelId}
      value={options.some((option) => option.id === control.value) ? control.value : null}
      onValueChange={onPick}
      options={options.map((option) => {
        const icon = glyphs.get(option.id);
        return {
          value: option.id,
          label: option.label,
          ...(icon === undefined ? {} : { icon }),
        };
      })}
    />
  );
}
