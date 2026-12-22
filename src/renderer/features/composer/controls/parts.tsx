import type { ReactNode } from 'react';
import type { ControlOption, ProviderStatus, SessionControl } from '../../../../shared/sessions';
import { valueGlyphs } from '../../../../shared/wording';
import { useStrings } from '../../../lib/i18n';
import { ChevronControl, type ChevronControlProps } from '../../../ui/ChevronControl';
import { confirm } from '../../../ui/ConfirmDialog';
import { MenuRadioGroup, MenuRadioItem } from '../../../ui/Menu';
import { type Side, Tooltip } from '../../../ui/Tooltip';
import { composerStrings } from '../strings';
import {
  type AppliesNote,
  appliesNote,
  type ContextReading,
  needsConfirmation,
  optionOf,
  riskTone,
  unrestrictedGrants,
} from './model';

export interface TipControlProps extends ChevronControlProps {
  /** What the control is, in the tool's own noun: the label only shows its value. */
  readonly tip: ReactNode;
  /** While its menu is open the tooltip stays away. */
  readonly tipOff?: boolean;
  /** Where the tooltip stands. Above by default; beside the control when Send is right above it. */
  readonly tipSide?: Side;
}

/** A chevron control that also says what it is under the pointer. Usable as a menu trigger. */
export function TipControl({ tip, tipOff, tipSide = 'top', ...rest }: TipControlProps) {
  return (
    <Tooltip label={tip} side={tipSide} disabled={tipOff}>
      <ChevronControl {...rest} />
    </Tooltip>
  );
}

/** Under this share of the tool's context, how much a conversation takes is not worth a word. */
export const CONTEXT_WORTH = 60;
const count = new Intl.NumberFormat();

/**
 * How much of the tool's context the conversation takes, in words ("Context 62 %"), from the
 * moment it is worth knowing; the exact numbers are its tooltip. Never a ring: a ring in this app
 * is the plan's use.
 */
export function ContextWord({
  reading,
  tipSide = 'top',
}: {
  readonly reading: ContextReading | null;
  readonly tipSide?: 'top' | 'right';
}) {
  const s = useStrings(composerStrings);
  if (reading === null || reading.percent < CONTEXT_WORTH) return null;
  return (
    <Tooltip
      side={tipSide}
      label={
        <span data-numeric="">
          {s.contextDetail(
            count.format(reading.used),
            count.format(reading.window),
            reading.percent,
          )}
        </span>
      }
    >
      <span
        className="composer-context"
        data-control="context"
        data-numeric=""
        data-tone={reading.tone === 'neutral' ? undefined : reading.tone}
      >
        {s.contextWord(reading.percent)}
      </span>
    </Tooltip>
  );
}

/** What every control of the row needs to know about the thread. */
export interface ControlScope {
  readonly provider: ProviderStatus;
  /** Unrestricted values ask once per thread. */
  readonly threadId: string;
  /** A turn runs or waits. */
  readonly busy: boolean;
  /** The thread has a session: a control that applies to a new session will not act on this one. */
  readonly started: boolean;
  readonly onControlChange: (controlId: string, value: string) => void;
}

/**
 * Picks a value of any control. A value the tool marks `unrestricted` asks
 * first, once per thread, saying in plain words what it hands over.
 */
export function usePick(scope: ControlScope): (control: SessionControl, id: string) => void {
  const s = useStrings(composerStrings);
  return (control, id) => {
    const option = optionOf(control, id);
    if (option === null || option.unavailable !== null || id === control.value) return;
    if (!needsConfirmation(option, control.value, unrestrictedGrants.has(scope.threadId))) {
      scope.onControlChange(control.id, id);
      return;
    }
    void confirm({
      title: s.confirmTitle(control.label, option.label),
      body: s.confirmBody(scope.provider.name),
      confirmLabel: s.confirmAction(option.label),
      warn: true,
    }).then((yes) => {
      if (!yes) return;
      unrestrictedGrants.add(scope.threadId);
      scope.onControlChange(control.id, id);
    });
  };
}

/** "from the next turn" or "in a new session", when a change would not act at once. */
export function useNoteText(): (note: AppliesNote | null) => string | null {
  const s = useStrings(composerStrings);
  return (note) => (note === null ? null : note === 'nextTurn' ? s.nextTurn : s.newSession);
}

export function noteOf(control: SessionControl, scope: ControlScope): AppliesNote | null {
  return appliesNote(control, { busy: scope.busy, started: scope.started });
}

const menuTone = (option: ControlOption): 'warn' | undefined => riskTone(option.risk);

/**
 * A control's values as the rows of a menu: a glyph and the tool's own word.
 * The glyph says what the value does (wording.ts); a value that has none
 * keeps an empty place while another row has one, so the words stay in line.
 */
export function OptionRows({
  control,
  providerId,
  onPick,
}: {
  readonly control: SessionControl;
  /** Whose control it is: the glyphs are read from that tool's own values. */
  readonly providerId: string;
  readonly onPick: (id: string) => void;
}) {
  const glyphs = valueGlyphs(providerId, control);
  return (
    <MenuRadioGroup value={control.value} onValueChange={onPick}>
      {control.options.map((option) => {
        const tip = option.unavailable ?? option.hint;
        const glyph = glyphs.get(option.id);
        return (
          <MenuRadioItem
            key={option.id}
            value={option.id}
            disabled={option.unavailable !== null}
            {...(glyph !== undefined
              ? { icon: glyph }
              : glyphs.size > 0
                ? { leading: <span className="ui-menu-no-glyph" aria-hidden="true" /> }
                : {})}
            {...(menuTone(option) === undefined ? {} : { tone: menuTone(option) })}
            {...(tip === null ? {} : { tip })}
          >
            {option.label}
          </MenuRadioItem>
        );
      })}
    </MenuRadioGroup>
  );
}
