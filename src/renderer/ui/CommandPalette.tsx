import { Dialog as Base } from '@base-ui/react/dialog';
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useLanguage, useStrings } from '../lib/i18n';
import { useStore } from '../lib/store';
import { Icon } from './Icon';
import { Keycap } from './Keycap';
import { useModalFlag } from './modal-state';
import { rank } from './palette-match';
import { commandPalette, type PaletteCommand, wordsOf } from './palette-store';
import { uiStrings } from './strings';

interface Entry {
  readonly command: PaletteCommand;
  readonly title: string;
  readonly group: string;
  readonly keywords?: readonly string[];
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
  useModalFlag(open);

  // Results: ranked within their group, groups in the order they were registered.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` says a source has new answers
  const results = useMemo(() => {
    if (!open) return [];
    const entries: Entry[] = commands
      .filter((command) => command.when === undefined || command.when())
      .map((command) => ({
        command,
        title: wordsOf(command.title, language),
        group: command.group === undefined ? '' : wordsOf(command.group, language),
        ...(command.keywords === undefined ? {} : { keywords: command.keywords }),
      }));
    const groups = [...new Set(entries.map((entry) => entry.group))];
    const ranked = rank(entries, query);
    // What the sources find comes after the commands, in the order each source gives.
    const found: Entry[] =
      query.trim() === ''
        ? []
        : sources.flatMap((source) =>
            source.find(query, language).map((command) => ({
              command,
              title: wordsOf(command.title, language),
              group: command.group === undefined ? '' : wordsOf(command.group, language),
            })),
          );
    return [
      ...groups.flatMap((group) => ranked.filter((entry) => entry.group === group)),
      ...found,
    ];
  }, [open, commands, sources, version, language, query]);

  const current = Math.min(active, Math.max(0, results.length - 1));

  // biome-ignore lint/correctness/useExhaustiveDependencies: follows the active row, whatever moved it
  useEffect(() => {
    list.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest' });
  }, [current, results]);

  const run = (entry: Entry | undefined): void => {
    if (entry === undefined) return;
    commandPalette.close();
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
        <Base.Viewport className="ui-dialog-viewport" data-placement="top">
          <Base.Popup className="ui-palette" aria-label={s.paletteLabel} initialFocus={input}>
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
                const { shortcut, keys, icon } = entry.command;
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
                      <Icon name={icon ?? 'corner-down-left'} />
                      <span className="ui-label">{entry.title}</span>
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
