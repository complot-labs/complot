import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useLanguage, useStrings } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { settingsSections } from '../../registries/settings-sections';
import { SearchGlyph } from '../../ui/icons';
import { RowControl } from './controls';
import { closeSettings, settingsDialog } from './dialog-store';
import { searchSettings } from './search';
import type { SettingsRow } from './section';
import { settingsStrings } from './strings';

const sections = Object.values(settingsSections);

/**
 * The settings dialog (Ctrl+,). Pages come from `registries/settings-sections.ts`;
 * the search box filters every row of every page in the current language.
 */
export function SettingsDialog() {
  const state = useStore(settingsDialog);
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog === null) return;
    if (state.open && !dialog.open) dialog.showModal();
    if (!state.open && dialog.open) dialog.close();
  }, [state.open]);

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape is handled natively by <dialog>; the click only catches the backdrop
    <dialog
      ref={ref}
      aria-labelledby="settings-title"
      onClose={() => closeSettings()}
      onClick={(event) => {
        if (event.target === event.currentTarget) closeSettings();
      }}
      className="app-no-drag m-auto h-(--dialog-h) w-(--dialog-w) overflow-hidden rounded-2xl bg-raised text-ink hairline backdrop:bg-scrim"
    >
      {state.open && <SettingsBody initialSection={state.section} />}
    </dialog>
  );
}

function SettingsBody({ initialSection }: { readonly initialSection: string | undefined }) {
  const s = useStrings(settingsStrings);
  const language = useLanguage();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(initialSection ?? sections[0]?.id ?? '');
  const matches = useMemo(() => searchSettings(sections, query, language), [query, language]);
  const searching = query.trim() !== '';
  const shown = searching ? matches : matches.filter((match) => match.section.id === selected);

  return (
    <div className="@container flex h-full flex-col">
      <h1 id="settings-title" className="px-16 pt-12 text-title font-semibold">
        {s.title}
      </h1>
      <div className="flex min-h-0 flex-1 @max-compact:flex-col">
        <nav className="flex w-(--settings-nav-w) shrink-0 flex-col gap-2 p-8 @max-compact:w-auto">
          <label className="mb-4 flex items-center gap-4 rounded-md bg-inset px-8 text-ink-3 hairline">
            <SearchGlyph />
            <input
              type="search"
              aria-label={s.search}
              placeholder={s.search}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="h-(--control-h) min-w-0 flex-1 bg-transparent text-ui text-ink outline-none placeholder:text-ink-3"
            />
          </label>
          <ul className="flex flex-col gap-2 @max-compact:flex-row">
            {matches.map(({ section }) => (
              <li key={section.id}>
                <button
                  type="button"
                  aria-current={!searching && section.id === selected ? 'page' : undefined}
                  onClick={() => {
                    setSelected(section.id);
                    setQuery('');
                  }}
                  className={`w-full rounded-md px-8 py-4 text-start text-ui ${!searching && section.id === selected ? 'bg-fill-2 text-ink' : 'text-ink-2 hover:bg-fill-1 hover:text-ink'}`}
                >
                  {section.label(language)}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <div className="min-h-0 flex-1 overflow-y-auto p-16 pt-8">
          {shown.length === 0 ? (
            <p className="text-ui text-ink-3">{s.noResults}</p>
          ) : (
            shown.map(({ section, rows }) => (
              <section key={section.id} aria-label={section.label(language)} className="mb-16">
                {searching && (
                  <h2 className="mb-4 text-meta text-ink-3">{section.label(language)}</h2>
                )}
                {!searching && section.Page !== undefined ? (
                  <section.Page />
                ) : (
                  rows.map((row) => <Row key={row.id} sectionId={section.id} row={row} />)
                )}
              </section>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function Row({ sectionId, row }: { readonly sectionId: string; readonly row: SettingsRow }) {
  const language = useLanguage();
  const labelId = `${useId()}-${sectionId}-${row.id}`;
  return (
    <div className="flex min-h-(--settings-row-h) items-center justify-between gap-12 hairline-b">
      <span id={labelId} className="text-ui">
        {row.label(language)}
      </span>
      <RowControl control={row.control} labelId={labelId} />
    </div>
  );
}
