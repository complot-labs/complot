/**
 * Start again, the same everywhere a routine's end is shown (the room's line, the schedule's
 * Ended list, the side panel). When the routine's end date has passed, the new end is asked
 * for right there, under the button pressed: a date, always, or until something. Nothing
 * sends the person to another screen.
 */
import { type FormEvent, useState } from 'react';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { DateField } from '../../../ui/DateField';
import { IconButton } from '../../../ui/IconButton';
import { Input } from '../../../ui/Input';
import { Popover } from '../../../ui/Popover';
import { Segmented } from '../../../ui/Segmented';
import { fail } from '../actions';
import { readingStrings } from '../reading/strings';
import { type NewEnd, newLife } from './model';
import { startAgain, startWithEnd } from './start-again';
import { scheduleStrings } from './strings';

const localDate = (at: Date): string =>
  `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;

export interface StartAgainProps {
  readonly kind: 'routine' | 'watch';
  readonly id: string;
  readonly name: string;
  /** Its glyph alone (a narrow room). */
  readonly narrow?: boolean;
  readonly variant?: 'outline';
}

export function StartAgain({ kind, id, name, narrow = false, variant }: StartAgainProps) {
  const r = useStrings(readingStrings);
  const w = useStrings(scheduleStrings);
  const language = useLanguage();
  const [why, setWhy] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [end, setEnd] = useState<NewEnd>(() => ({
    lasts: 'until',
    date: localDate(new Date(Date.now() + 7 * 24 * 60 * 60_000)),
    condition: '',
  }));
  const press = (): void => {
    if (why !== null) return;
    setBusy(true);
    void startAgain(kind, id)
      .then(setWhy)
      .finally(() => setBusy(false));
  };
  const life = newLife(end);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (life === null) return;
    setBusy(true);
    startWithEnd(id, life)
      .then(() => setWhy(null))
      .catch(fail)
      .finally(() => setBusy(false));
  };
  const trigger = narrow ? (
    <IconButton
      size={24}
      icon="rotate-ccw"
      label={r.startAgain}
      data-action="start-again"
      onClick={press}
    />
  ) : (
    <Button
      size={24}
      icon="rotate-ccw"
      variant={variant}
      loading={busy && why === null}
      data-action="start-again"
      onClick={press}
    >
      {r.startAgain}
    </Button>
  );
  return (
    <Popover
      open={why !== null}
      onOpenChange={(open) => {
        if (!open) setWhy(null);
      }}
      side="bottom"
      align="end"
      title={w.newEndTitle(name)}
      className="sc-new-end"
      trigger={trigger}
    >
      <form className="sc-new-end-form" onSubmit={submit} data-form="new-end">
        <p className="sc-new-end-why">{why}</p>
        <Segmented
          label={w.lasts}
          value={end.lasts}
          onValueChange={(lasts) => setEnd({ ...end, lasts })}
          block
          options={[
            { value: 'until', label: w.lastsDate },
            { value: 'always', label: w.lastsAlways },
            { value: 'when', label: w.lastsCondition },
          ]}
        />
        {end.lasts === 'until' && (
          <DateField
            value={end.date}
            language={language}
            label={w.endDate}
            min={localDate(new Date())}
            field="new-end-date"
            onValueChange={(date) => setEnd({ ...end, date })}
          />
        )}
        {end.lasts === 'when' && (
          <Input
            size={28}
            value={end.condition}
            maxLength={200}
            aria-label={w.lastsCondition}
            placeholder={w.lastsConditionPlaceholder}
            data-field="new-end-condition"
            onChange={(event) => setEnd({ ...end, condition: event.currentTarget.value })}
          />
        )}
        <div className="sc-new-end-actions">
          <Button
            size={28}
            type="submit"
            variant="primary"
            disabled={life === null}
            loading={busy}
            data-action="start-with-end"
          >
            {r.startAgain}
          </Button>
        </div>
      </form>
    </Popover>
  );
}
