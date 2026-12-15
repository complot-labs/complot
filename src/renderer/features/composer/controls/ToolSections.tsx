import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import type { ProviderId, ProviderStatus, SessionControl } from '../../../../shared/sessions';
import { ProviderMark } from '../../../assets/marks/ProviderMark';
import { useStrings } from '../../../lib/i18n';
import { useSetting } from '../../../lib/settings';
import { Icon } from '../../../ui/Icon';
import { Tooltip } from '../../../ui/Tooltip';
import { composerStrings } from '../strings';
import type { ProviderPick } from '../types';
import { EffortRow } from './EffortRow';
import {
  type ControlSets,
  flattenGroups,
  foldedAtStart,
  groupOptions,
  nextEntry,
  type OptionGroup,
  type PickerEntry,
  splitControls,
} from './model';
import { type ControlScope, noteOf, useNoteText, usePick } from './parts';

/**
 * The model picker of a begun conversation: its own tool first, under its
 * mark and name, with its models and its effort; then every other ready
 * tool under its mark and name with its models. A long list folds to the
 * tool's name. A model of another tool hands the conversation over to it.
 */
export interface ToolSectionsProps {
  readonly sets: ControlSets;
  readonly scope: ControlScope;
  /** The other ready tools, in the app's order. */
  readonly others: readonly ProviderStatus[];
  readonly loadControls: (providerId: ProviderId) => Promise<readonly SessionControl[]>;
  readonly onHandOff: (pick: ProviderPick) => void;
  readonly search: RefObject<HTMLInputElement | null>;
  readonly close: () => void;
}

type Listed = { readonly model: SessionControl | null } | { readonly error: string };

/** A search row only above this many models: the kit's number for a filter row. */
const SEARCH_ABOVE = 10;
/** Another tool's list, read at most once a minute: a picker opened again reads it once. */
const LISTED_MS = 60_000;
const listed = new Map<
  ProviderId,
  { readonly at: number; readonly promise: Promise<readonly SessionControl[]> }
>();

function listOf(
  providerId: ProviderId,
  load: (providerId: ProviderId) => Promise<readonly SessionControl[]>,
): Promise<readonly SessionControl[]> {
  const now = Date.now();
  const kept = listed.get(providerId);
  if (kept !== undefined && now - kept.at < LISTED_MS) return kept.promise;
  const promise = load(providerId);
  listed.set(providerId, { at: now, promise });
  promise.catch(() => listed.delete(providerId));
  return promise;
}

type Section =
  | { readonly tool: ProviderStatus; readonly state: 'loading' }
  | { readonly tool: ProviderStatus; readonly state: 'failed'; readonly error: string }
  | {
      readonly tool: ProviderStatus;
      readonly state: 'ready';
      readonly groups: readonly OptionGroup[];
      readonly folded: boolean;
    };

export function ToolSections({
  sets,
  scope,
  others,
  loadControls,
  onHandOff,
  search,
  close,
}: ToolSectionsProps) {
  const s = useStrings(composerStrings);
  const listId = useId();
  const pick = usePick(scope);
  const noteText = useNoteText();
  const recent = useSetting('composer.recentModels');
  const { provider } = scope;
  const [lists, setLists] = useState<ReadonlyMap<ProviderId, Listed>>(() => new Map());
  // The tools whose folding the person turned from how it started.
  const [turned, setTurned] = useState<ReadonlySet<ProviderId>>(() => new Set());
  const [query, setQuery] = useState('');
  const [moved, setMoved] = useState<number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const searching = query.trim() !== '';
  const othersKey = others.map((tool) => tool.id).join('\n');

  // biome-ignore lint/correctness/useExhaustiveDependencies: `othersKey` stands for the tools listed
  useEffect(() => {
    let alive = true;
    for (const tool of others) {
      listOf(tool.id, loadControls).then(
        (controls) => {
          if (alive) setLists((now) => new Map(now).set(tool.id, splitControls(controls)));
        },
        (error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          if (alive) setLists((now) => new Map(now).set(tool.id, { error: message }));
        },
      );
    }
    return () => {
      alive = false;
    };
  }, [othersKey, loadControls]);

  const model = sets.model;
  const ownGroups =
    model === null ? [] : groupOptions(model.options, query, recent[provider.id] ?? []);
  const sections: Section[] = others.flatMap((tool): Section[] => {
    const entry = lists.get(tool.id);
    if (entry === undefined) return searching ? [] : [{ tool, state: 'loading' }];
    if ('error' in entry) return searching ? [] : [{ tool, state: 'failed', error: entry.error }];
    // A tool with no model to pick has nothing to offer here.
    if (entry.model === null || entry.model.options.length === 0) return [];
    const groups = groupOptions(entry.model.options, query, []);
    if (searching && groups.length === 0) return [];
    const folded = !searching && foldedAtStart(entry.model.options.length) !== turned.has(tool.id);
    return [{ tool, state: 'ready', groups, folded }];
  });

  const entries: PickerEntry[] = [
    ...flattenGroups(ownGroups).map(
      (option): PickerEntry => ({ kind: 'model', providerId: provider.id, option }),
    ),
    ...sections.flatMap((section): PickerEntry[] => {
      if (section.state !== 'ready') return [];
      const head: PickerEntry[] = searching ? [] : [{ kind: 'tool', providerId: section.tool.id }];
      if (section.folded) return head;
      return [
        ...head,
        ...flattenGroups(section.groups).map(
          (option): PickerEntry => ({ kind: 'model', providerId: section.tool.id, option }),
        ),
      ];
    }),
  ];
  const current = entries.findIndex(
    (entry) =>
      entry.kind === 'model' &&
      entry.providerId === provider.id &&
      entry.option.id === model?.value,
  );
  const active =
    moved !== null && moved < entries.length
      ? moved
      : searching
        ? nextEntry(entries, 0, 1)
        : current;
  const count =
    (model?.options.length ?? 0) +
    [...lists.values()].reduce(
      (sum, entry) => sum + ('model' in entry ? (entry.model?.options.length ?? 0) : 0),
      0,
    );
  const searchable = count > SEARCH_ABOVE;
  const modelNote = model === null ? null : noteText(noteOf(model, scope));

  // The active row stays in view while the arrows walk the list.
  useEffect(() => {
    if (active < 0) return;
    list.current?.querySelector('[data-highlighted]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const toggle = (providerId: ProviderId): void => {
    setTurned((now) => {
      const next = new Set(now);
      if (!next.delete(providerId)) next.add(providerId);
      return next;
    });
  };

  const act = (entry: PickerEntry | undefined): void => {
    if (entry === undefined) return;
    if (entry.kind === 'tool') {
      toggle(entry.providerId);
      return;
    }
    if (entry.option.unavailable !== null) return;
    if (entry.providerId === provider.id) {
      if (model !== null) pick(model, entry.option.id);
    } else {
      onHandOff({ providerId: entry.providerId, modelId: entry.option.id });
    }
    close();
  };

  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const next = nextEntry(entries, active < 0 ? (step === 1 ? 0 : -1) : active + step, step);
      if (next >= 0) setMoved(next);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      act(entries[active]);
    }
  };

  let index = -1;
  /** The next row's place in the keyboard's walk, with what it needs to be one. */
  const rowOf = (entry: PickerEntry): RowState => {
    index += 1;
    const mine = index;
    const disabled = entry.kind === 'model' && entry.option.unavailable !== null;
    return {
      id: `${listId}-${mine}`,
      highlighted: mine === active,
      disabled,
      onMove: mine === active || disabled ? undefined : () => setMoved(mine),
      onAct: () => act(entry),
    };
  };

  const modelRows = (groups: readonly OptionGroup[], providerId: ProviderId, own: boolean) =>
    groups.map((group, at) => {
      const heading = group.recent ? s.recent : group.label;
      return (
        // biome-ignore lint/a11y/useSemanticElements: a fieldset is a form control; this groups options of a listbox
        <div key={heading ?? `rest-${at}`} role="group" aria-label={heading ?? undefined}>
          {heading !== null && <div className="ui-menu-label composer-picker-sub">{heading}</div>}
          {group.options.map((option) => {
            const tip = option.unavailable ?? option.hint;
            // The check says what the conversation uses: another tool's list has none.
            const chosen = own && option.id === model?.value;
            const element = (
              <Row
                key={option.id}
                row={rowOf({ kind: 'model', providerId, option })}
                selected={chosen}
                tip={tip !== null}
                className="ui-menu-item"
                data={{ 'data-option': option.id, 'data-provider': providerId }}
              >
                <span className="ui-menu-no-glyph" aria-hidden="true" />
                <span className="ui-label">{option.label}</span>
                {chosen && (
                  <span className="ui-menu-trail">
                    <Icon name="check" />
                  </span>
                )}
              </Row>
            );
            return tip === null ? (
              element
            ) : (
              <Tooltip key={option.id} label={tip} side="right">
                {element}
              </Tooltip>
            );
          })}
        </div>
      );
    });

  const ownRows = modelRows(ownGroups, provider.id, true);

  return (
    <div className="composer-picker-main" data-layout="tools">
      <div className={searchable ? 'ui-menu-filter' : 'sr-only'}>
        <Icon name="search" />
        <input
          ref={search}
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={`${listId}-own ${listId}-others`}
          aria-autocomplete={searchable ? 'list' : 'none'}
          aria-activedescendant={active < 0 ? undefined : `${listId}-${active}`}
          aria-label={searchable ? s.searchModels : (model?.label ?? s.tools)}
          placeholder={searchable ? s.searchModels : undefined}
          readOnly={!searchable}
          spellCheck={false}
          autoComplete="off"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setMoved(null);
          }}
          onKeyDown={onSearchKey}
        />
      </div>
      <div
        ref={list}
        className="ui-menu-list composer-picker-list"
        data-filtering={searching ? '' : undefined}
      >
        <div id={`${listId}-own`} role="listbox" aria-label={provider.name}>
          <div className="composer-picker-head" data-own="">
            <ProviderMark id={provider.id} size={14} />
            <span className="ui-label">{provider.name}</span>
          </div>
          {modelNote !== null && model !== null && (
            <div className="ui-menu-label composer-picker-sub">
              {s.withNote(model.label, modelNote)}
            </div>
          )}
          {ownRows}
        </div>
        {sets.effort !== null && !searching && (
          <EffortRow control={sets.effort} scope={scope} onPick={pick} />
        )}
        <div id={`${listId}-others`} role="listbox" aria-label={s.tools}>
          {sections.map((section) => {
            const { tool } = section;
            const head = (
              <>
                <ProviderMark id={tool.id} size={14} />
                <span className="ui-label">{tool.name}</span>
              </>
            );
            if (section.state !== 'ready') {
              return (
                // biome-ignore lint/a11y/useSemanticElements: a fieldset is a form control; this groups options of a listbox
                <div key={tool.id} role="group" aria-label={tool.name}>
                  <div className="ui-menu-sep" />
                  <div className="composer-picker-head">{head}</div>
                  {section.state === 'failed' && (
                    <div className="composer-picker-empty composer-picker-sub">
                      {s.listFailed(section.error)}
                    </div>
                  )}
                </div>
              );
            }
            return (
              // biome-ignore lint/a11y/useSemanticElements: a fieldset is a form control; this groups options of a listbox
              <div key={tool.id} role="group" aria-label={tool.name}>
                <div className="ui-menu-sep" />
                {searching ? (
                  <div className="composer-picker-head">{head}</div>
                ) : (
                  <Row
                    row={rowOf({ kind: 'tool', providerId: tool.id })}
                    selected={false}
                    tip={false}
                    className="ui-menu-item composer-picker-head"
                    data={{ 'data-tool': tool.id, 'data-folded': section.folded ? '' : undefined }}
                  >
                    {head}
                    <span className="ui-menu-trail">
                      <Icon name={section.folded ? 'chevron-right' : 'chevron-down'} />
                    </span>
                  </Row>
                )}
                {!section.folded && modelRows(section.groups, tool.id, false)}
              </div>
            );
          })}
        </div>
        {searching && entries.length === 0 && (
          <div className="composer-picker-empty">{s.noModels}</div>
        )}
      </div>
    </div>
  );
}

interface RowState {
  readonly id: string;
  readonly highlighted: boolean;
  readonly disabled: boolean;
  readonly onMove: (() => void) | undefined;
  readonly onAct: () => void;
}

/** One row the keyboard walks: the search field holds the focus and acts on it with Enter. */
function Row({
  row,
  selected,
  tip,
  className,
  data,
  children,
}: {
  readonly row: RowState;
  readonly selected: boolean;
  readonly tip: boolean;
  readonly className: string;
  readonly data: Readonly<Record<`data-${string}`, string | undefined>>;
  readonly children: ReactNode;
}) {
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the search field holds the keyboard and acts on the active row with Enter
    <div
      {...data}
      id={row.id}
      role="option"
      tabIndex={-1}
      aria-selected={selected}
      aria-disabled={row.disabled || undefined}
      className={className}
      data-highlighted={row.highlighted ? '' : undefined}
      data-disabled={row.disabled ? '' : undefined}
      data-tip={tip ? '' : undefined}
      onMouseMove={row.onMove}
      onClick={row.onAct}
    >
      {children}
    </div>
  );
}
