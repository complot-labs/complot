import { useLayoutEffect, useRef } from 'react';
import type { RowContext } from '../../../shared/settings-schema';
import { useLanguage } from '../../lib/i18n';
import { SettingsCard } from '../../ui';
import { watchSteppers } from '../../ui/equal-steppers';
import { cardShown, type ModelCard, type ModelPage, rowShown } from './model';
import { RowView } from './RowView';

export interface PageViewProps {
  readonly page: ModelPage;
  readonly context: RowContext;
}

/** One page: its cards in a column of at most 640 px. */
export function PageView({ page, context }: PageViewProps) {
  const column = useRef<HTMLDivElement>(null);
  // The steppers of the page share a width: their minus buttons line up down the page.
  useLayoutEffect(() => (column.current === null ? undefined : watchSteppers(column.current)), []);
  return (
    <div className="settings-column" data-page={page.spec.id} ref={column}>
      {page.cards
        .filter((card) => cardShown(card, context))
        .map((card) => (
          <CardView key={card.id} card={card} context={context} />
        ))}
    </div>
  );
}

function CardView({ card, context }: { readonly card: ModelCard; readonly context: RowContext }) {
  const language = useLanguage();
  const rows = card.rows.filter((row) => rowShown(row, context));
  const label = card.label === null ? undefined : card.label(language);
  const Component = card.Component;

  // A card without rows is drawn by its component alone, under the card's label.
  if (rows.length === 0) {
    if (Component === null) return null;
    // A component that heads its own parts (an empty label) is drawn bare.
    if (label === undefined || label === '') return <Component />;
    return (
      <section className="ui-settings-group" aria-label={label}>
        <h3 className="ui-settings-label">{label}</h3>
        <Component />
      </section>
    );
  }
  return (
    <SettingsCard {...(label === undefined ? {} : { label })}>
      {rows.map((row) => (
        <RowView key={row.spec.id} row={row} />
      ))}
      {Component !== null && <Component />}
    </SettingsCard>
  );
}
