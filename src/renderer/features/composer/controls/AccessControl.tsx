import { type RefObject, useState } from 'react';
import type { SessionControl } from '../../../../shared/sessions';
import { valueGlyphs } from '../../../../shared/wording';
import { useStrings } from '../../../lib/i18n';
import { Menu } from '../../../ui/Menu';
import { useOpenSide } from '../../../ui/open-side';
import type { Side } from '../../../ui/Tooltip';
import { composerStrings } from '../strings';
import { accessGlyph, controlTone, type RowLevel, valueLabel } from './model';
import { type ControlScope, noteOf, OptionRows, TipControl, useNoteText, usePick } from './parts';

export interface AccessControlProps {
  readonly control: SessionControl;
  /** Its place among the access controls: each keeps its own glyph. */
  readonly index: number;
  readonly level: RowLevel;
  readonly scope: ControlScope;
  /** The pill: the menu opens clear of it, like the menu of "+". */
  readonly anchor?: RefObject<Element | null>;
  /** The control's edge the menu lines up with: its start by default, its end from the row under the box. */
  readonly align?: 'start' | 'end';
  /** Where its tooltip stands: above it by default; beside it in the row under the box. */
  readonly tipSide?: Side;
}

/**
 * One access control of the tool: its current value in the tool's own words
 * and with that value's glyph (the control's own when the value has none),
 * in the warning color when the value widens what may happen and in the
 * failure color when it removes the limits. Two controls stay two controls.
 */
export function AccessControl({
  control,
  index,
  level,
  scope,
  anchor,
  align = 'start',
  tipSide = 'top',
}: AccessControlProps) {
  const s = useStrings(composerStrings);
  const side = useOpenSide('top');
  const [open, setOpen] = useState(false);
  const pick = usePick(scope);
  const note = useNoteText()(noteOf(control, scope));
  const value = valueLabel(control);
  const glyph = level >= 2;
  const noun = note === null ? control.label : s.withNote(control.label, note);
  return (
    <Menu
      side={side}
      align={align}
      {...(anchor === undefined ? {} : { clearOf: anchor, className: 'composer-foot-menu' })}
      open={open}
      onOpenChange={setOpen}
      trigger={
        <TipControl
          tip={glyph ? s.valueOf(noun, value) : noun}
          tipOff={open}
          tipSide={tipSide}
          aria-label={s.valueOf(control.label, value)}
          data-control={control.id}
          icon={
            valueGlyphs(scope.provider.id, control).get(control.value) ??
            accessGlyph(control, index)
          }
          {...(controlTone(control) === undefined ? {} : { tone: controlTone(control) })}
          {...(glyph ? { chevron: false } : { label: value })}
        />
      }
    >
      {note !== null && <div className="ui-menu-label">{noun}</div>}
      <OptionRows
        control={control}
        providerId={scope.provider.id}
        onPick={(id) => pick(control, id)}
      />
    </Menu>
  );
}
