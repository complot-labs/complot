import { Dialog as Base } from '@base-ui/react/dialog';
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { PALETTE_RECENT_KEPT } from '../../shared/palette';
import { usePlace } from '../features/shell/place';
import { useLanguage, useStrings } from '../lib/i18n';
import { getSetting, setSetting, useSetting } from '../lib/settings';
import { useStore } from '../lib/store';
import { Icon } from './Icon';
import { Keycap } from './Keycap';
import { runsIn } from './keys';
import { useModalFlag } from './modal-state';
import { FORM_WIDTH, useOverMain } from './over-main';
import { arrangePalette, type PaletteEntry } from './palette-arrange';
import { commandPalette } from './palette-store';
import { StateMark } from './StateMark';
import { uiStrings } from './strings';

/** A command ran from the palette: it is listed first next time. */
function remember(id: string): void {
  const next = [id, ...getSetting('palette.recent').filter((other) => other !== id)];
  setSetting('palette.recent', next.slice(0, PALETTE_RECENT_KEPT)).catch(() => undefined);
}

/**
 * The palette's surface: one input row, grouped results, keycaps on the right.
 * It holds no commands of its own — features add them through
 * `commandPalette.register(…)`. Mounted once by `UiProvider`.
 */
export function CommandPalette() {
  const s = useStrings(uiStrings);
  const language = useLanguage();
  const { open, commands, sources, version } = useStore(commandPalette.store);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  // The palette dims nothing: it counts as open, not as a veil.
  useModalFlag(open, false);
  const place = useOverMain(open, FORM_WIDTH);

  const recent = useSetting('palette.recent');
  // What is on screen: its commands lead, and only the keys that run in it are shown.
  const shown = usePlace();
  // Results: recent first, then what the sources and the commands answer (see palette-arrange.ts).
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` says a source has new answers
  const results = useMemo(
    () =>
      open
        ? arrangePalette({
            commands,
            sources,
            recent,
            query,
            language,
            recentLabel: s.paletteRecent,
            front: shown === 'terminals' ? 'desk' : shown,
          })
        : [],
    [open, commands, sources, version, language, query, recent, s.paletteRecent, shown],
  );

  const current = Math.min(active, Math.max(0, results.length - 1));

  // biome-ignore lint/correctness/useExhaustiveDependencies: follows the active row, whatever moved it
  useEffect(() => {
    list.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest' });
  }, [current, results]);

  // A list longer than its box says so: it fades at the end while there is more under it,
  // instead of ending through the letters of a row.
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when the rows change
  useEffect(() => {
    const box = list.current;
    if (box === null) return;
    const read = (): void => {
      box.toggleAttribute('data-more', box.scrollTop + box.clientHeight < box.scrollHeight - 1);
    };
    read();
    box.addEventListener('scroll', read, { passive: true });
    return () => box.removeEventListener('scroll', read);
  }, [results]);

  const run = (entry: PaletteEntry | undefined): void => {
    if (entry === undefined) return;
    commandPalette.close();
    remember(entry.command.id);
    entry.command.run();
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    const last = results.length - 1;
    if (event.key === 'ArrowDown') setActive(current >= last ? 0 : current + 1);
    else if (event.key === 'ArrowUp') setActive(current <= 0 ? last : current - 1);
    else if (event.key === 'Home' && event.ctrlKey) setActive(0);
    else if (event.key === 'End' && event.ctrlKey) setActive(last);
    else if (event.key === 'Enter') run(results[current]);
    else return;
    event.preventDefault();
  };

  return (
    <Base.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) commandPalette.close();
      }}
      onOpenChangeComplete={(next) => {
        if (!next) {
          setQuery('');
          setActive(0);
        }
      }}
    >
      <Base.Portal>
        <Base.Backdrop className="ui-backdrop" data-clear="" />
        <Base.Viewport className="ui-dialog-viewport" data-placement="top" style={place}>
          <Base.Popup
            className="ui-palette ui-glass"
            data-weight="thick"
            aria-label={s.paletteLabel}
            initialFocus={input}
          >
            <div className="ui-palette-input">
              <Icon name="search" />
              <input
                ref={input}
                type="text"
                role="combobox"
                aria-expanded="true"
                aria-controls={listId}
                aria-activedescendant={results[current] ? `${listId}-${current}` : undefined}
                aria-label={s.paletteLabel}
                placeholder={s.palettePlaceholder}
                spellCheck={false}
                autoComplete="off"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setActive(0);
                }}
                onKeyDown={onKeyDown}
              />
            </div>
            <div ref={list} id={listId} className="ui-palette-list" role="listbox">
              {results.length === 0 && (
                <p className="ui-palette-empty">
                  {commands.length === 0 ? s.paletteNoCommands : s.paletteEmpty}
                </p>
              )}
              {results.map((entry, index) => {
                const heading = entry.group !== '' && entry.group !== results[index - 1]?.group;
                const { keys, icon, tone, mark, note } = entry.command;
                // Two sections may give one key to different commands: a keycap stands only
                // beside the command its key runs here.
                const shortcut =
                  entry.command.shortcut !== undefined && runsIn(entry.command.shortcut, shown)
                    ? entry.command.shortcut
                    : undefined;
                return (
                  <div key={entry.command.id} role="presentation">
                    {heading && (
                      <div className="ui-menu-label" role="presentation">
                        {entry.group}
                      </div>
                    )}
                    {/* biome-ignore lint/a11y/useKeyWithClickEvents: the input above owns the keyboard (aria-activedescendant) */}
                    {/* biome-ignore lint/a11y/useFocusableInteractive: same; options are never focused themselves */}
                    <div
                      id={`${listId}-${index}`}
                      role="option"
                      aria-selected={index === current}
                      data-active={index === current ? '' : undefined}
                      className="ui-palette-item"
                      onPointerMove={() => setActive(index)}
                      onClick={() => run(entry)}
                    >
                      {mark === undefined ? (
                        <span className="ui-palette-icon" data-tone={tone}>
                          <Icon name={icon ?? 'corner-down-left'} />
                        </span>
                      ) : (
                        <StateMark state={mark} size={16} />
                      )}
                      <span className="ui-label">{entry.title}</span>
                      {note !== undefined && <span className="ui-palette-note">{note}</span>}
                      {(shortcut !== undefined || keys !== undefined) && (
                        <Keycap
                          {...(shortcut === undefined ? {} : { shortcut })}
                          {...(keys === undefined ? {} : { keys })}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </Base.Popup>
        </Base.Viewport>
      </Base.Portal>
    </Base.Root>
  );
}
