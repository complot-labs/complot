import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { withModelEffort } from '../../../../shared/composer';
import {
  type ControlOption,
  isModeValue,
  type ProviderId,
  type ProviderStatus,
  type SessionControl,
} from '../../../../shared/sessions';
import { ProviderMark } from '../../../assets/marks/ProviderMark';
import { useStrings } from '../../../lib/i18n';
import { getSetting, setSetting, useSetting } from '../../../lib/settings';
import { Icon } from '../../../ui/Icon';
import { useOpenSide } from '../../../ui/open-side';
import { Popover } from '../../../ui/Popover';
import { type Side, Tooltip } from '../../../ui/Tooltip';
import { WorkingMark } from '../motif';
import { composerStrings } from '../strings';
import type { ProviderPick } from '../types';
import { EffortSlider } from './EffortSlider';
import { restingLevel } from './effort';
import {
  type ControlSets,
  chosenModelName,
  flattenGroups,
  groupOptions,
  otherTools,
  type RowLevel,
  splitControls,
  valueLabel,
} from './model';
import { type ControlScope, noteOf, TipControl, useNoteText, usePick } from './parts';
import { ToolTab } from './ToolTab';

export interface ModelControlProps {
  readonly sets: ControlSets;
  readonly level: RowLevel;
  readonly scope: ControlScope;
  /** Every tool the app knows; the rail shows them when the thread may still change tool. */
  readonly providers: readonly ProviderStatus[];
  readonly canSwitchProvider: boolean;
  readonly onProviderChange: ((pick: ProviderPick) => void) | undefined;
  readonly loadControls:
    | ((providerId: ProviderId) => Promise<readonly SessionControl[]>)
    | undefined;
  readonly onOpenProviderSettings: ((providerId: ProviderId) => void) | undefined;
  /**
   * A begun conversation: the rail holds its own tool first, then every other
   * ready tool, and picking another tool's model hands the conversation over.
   */
  readonly onHandOff?: ((pick: ProviderPick) => void) | undefined;
  /** The pill: the picker opens clear of it, its end in line with the control's. */
  readonly anchor?: RefObject<Element | null>;
  /** The control's edge the picker lines up with, when not its end. */
  readonly align?: 'start' | 'end';
  /** The type of the chip: the message box's row reads it in the type of names; a foot in `meta`. */
  readonly text?: 'ui' | 'meta';
  /**
   * Where the chip's tooltip stands: beside it by default (in a row of controls under the
   * text); above the pill where the chip shares the line with the text, so it covers no words.
   */
  readonly tipSide?: Side;
  /**
   * A new thread: the same picker behind a glyph of its own, where a model picked is one more
   * run of the same request instead of the thread's model. `providers` are then the tools a run
   * may use; nothing is chosen here, so nothing is checked and no effort is set.
   */
  readonly adding?: { readonly label: string; readonly onAdd: (pick: ProviderPick) => void };
}

/**
 * The model control: the tool's mark, the model's exact name and, in quiet
 * gray, the value of the tool's effort-like control. It opens the picker.
 */
export function ModelControl(props: ModelControlProps) {
  const { sets, level, scope } = props;
  const s = useStrings(composerStrings);
  const side = useOpenSide('top');
  const [open, setOpen] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const { provider } = scope;
  const efforts = useSetting('composer.modelEfforts');
  // A model just chosen in the picker: once the tool's controls describe it, its effort becomes
  // the one last set with that model, or the model's own default.
  const chosen = useRef<Chosen | null>(null);
  const modelId = sets.model?.value ?? null;
  const effortControl = sets.effort;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the controls coming to describe the chosen model is the trigger
  useEffect(() => {
    const wanted = chosen.current;
    if (wanted === null || provider.id !== wanted.providerId || modelId !== wanted.modelId) return;
    // A mode was on: whether the chosen model has it too is known once the tool has answered for
    // that model. Until then the list is the one before it, with the model's name laid over.
    if (wanted.held !== null && effortControl === wanted.held) return;
    chosen.current = null;
    if (effortControl === null) return;
    // A mode that is on is the thread's, not a level kept with a model: it stays where the
    // chosen model has it too.
    if (isModeValue(effortControl, effortControl.value)) return;
    const last = efforts[wanted.providerId]?.[wanted.modelId];
    const target =
      last !== undefined &&
      !isModeValue(effortControl, last) &&
      effortControl.options.some((option) => option.id === last && option.unavailable === null)
        ? last
        : effortControl.defaultValue;
    // A mode the chosen model does not have is over: the level is set in its place, so going
    // back to a model that has it does not bring it back.
    const over = wanted.held !== null;
    if (target !== '' && (over || target !== effortControl.value)) {
      scope.onControlChange(effortControl.id, target);
    }
  }, [provider.id, modelId, effortControl]);
  // The chip names the model without its context window's size: the picker keeps the whole label.
  const model = sets.model === null ? provider.name : chosenModelName(sets.model);
  const effort = sets.effort === null ? null : valueLabel(sets.effort);
  const said = [provider.name, sets.model === null ? null : model, effort]
    .filter((part) => part !== null)
    .join(' · ');
  // The tooltip says only what the control does not draw: the tool behind the mark, and
  // whatever word a narrow foot dropped.
  const named = level < 3;
  const unsaid = [
    named && sets.model === null ? null : provider.name,
    named || sets.model === null ? null : model,
    level === 0 ? null : effort,
  ]
    .filter((part) => part !== null)
    .join(' · ');
  return (
    <Popover
      side={side}
      align={props.align ?? (props.anchor === undefined ? 'start' : 'end')}
      {...(props.anchor === undefined ? {} : { clearOf: props.anchor })}
      // It stays in the page it belongs to (the main area), under the window's strip.
      boundary={props.anchor?.current?.closest('main') ?? null}
      open={open}
      onOpenChange={setOpen}
      title={sets.model?.label ?? s.tools}
      hideTitle
      className="composer-picker"
      initialFocus={search}
      trigger={
        props.adding !== undefined ? (
          <TipControl
            text={props.text ?? 'meta'}
            tip={props.adding.label}
            tipSide="left"
            tipOff={open}
            aria-label={props.adding.label}
            data-control="add-run"
            icon="layers"
            chevron={false}
          />
        ) : (
          <TipControl
            text={props.text ?? 'meta'}
            className="composer-model"
            tip={unsaid}
            tipSide={props.tipSide ?? 'left'}
            tipOff={open || unsaid === ''}
            aria-label={said}
            data-control="model"
            mark={<ProviderMark id={provider.id} size={14} />}
            // Narrowest, the label goes but the chevron stays: it still reads as a menu, as the
            // controls beside it do.
            chevron
            {...(level < 3 ? { label: model } : {})}
            {...(level === 0 && effort !== null ? { detail: effort } : {})}
          />
        )
      }
    >
      <ModelPicker {...props} search={search} chosen={chosen} close={() => setOpen(false)} />
    </Popover>
  );
}

/** A model chosen in the picker whose effort is still to be set. */
interface Chosen {
  readonly providerId: string;
  readonly modelId: string;
  /** The effort control as it stood when the model was picked with a mode of it on; else `null`. */
  readonly held: SessionControl | null;
}

type Loaded =
  | { readonly id: ProviderId; readonly sets: ControlSets }
  | { readonly id: ProviderId; readonly error: string };

/** A search row only above this many models: the kit's number for a filter row. */
const SEARCH_ABOVE = 10;

/** The first option at or after `from`, walking by `step`, that can be picked. */
function nextPickable(options: readonly ControlOption[], from: number, step: 1 | -1): number {
  const count = options.length;
  for (let n = 0; n < count; n++) {
    const index = (((from + step * n) % count) + count) % count;
    if (options[index]?.unavailable === null) return index;
  }
  return -1;
}

/** The tool has not said what it has yet: nothing was looked for, so nothing "does not match". */
const untold = (sets: ControlSets): boolean =>
  sets.model === null && sets.effort === null && sets.access.length + sets.other.length === 0;

function ModelPicker({
  sets: ownSets,
  scope,
  providers,
  canSwitchProvider,
  onProviderChange,
  loadControls,
  onOpenProviderSettings,
  onHandOff,
  adding,
  search,
  chosen,
  close,
}: ModelControlProps & {
  readonly search: RefObject<HTMLInputElement | null>;
  readonly chosen: RefObject<Chosen | null>;
  readonly close: () => void;
}) {
  const s = useStrings(composerStrings);
  const listId = useId();
  const pick = usePick(scope);
  const railBox = useRef<HTMLDivElement>(null);
  const noteText = useNoteText();
  const recent = useSetting('composer.recentModels');
  const efforts = useSetting('composer.modelEfforts');
  const { provider } = scope;
  const [browsing, setBrowsing] = useState<ProviderId>(provider.id);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [query, setQuery] = useState('');
  const own = browsing === provider.id;
  const sets = own ? ownSets : loaded !== null && 'sets' in loaded ? loaded.sets : null;
  const model = sets?.model ?? null;
  const groups = model === null ? [] : groupOptions(model.options, query, recent[browsing] ?? []);
  const flat = flattenGroups(groups);
  const current = flat.findIndex((option) => option.id === model?.value);
  const [moved, setMoved] = useState<number | null>(null);
  const active = moved !== null && moved < flat.length ? moved : query === '' ? current : 0;
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (own || loadControls === undefined) return;
    let alive = true;
    setLoaded(null);
    loadControls(browsing).then(
      (controls) => {
        if (alive) setLoaded({ id: browsing, sets: splitControls(controls) });
      },
      (error: unknown) => {
        if (alive) {
          setLoaded({
            id: browsing,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      },
    );
    return () => {
      alive = false;
    };
  }, [browsing, own, loadControls]);

  // The active row stays in view while the arrows walk the list.
  useEffect(() => {
    if (active < 0) return;
    list.current?.querySelector('[data-highlighted]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  // A model of a tool that has an effort-like control keeps the picker open: the effort is the
  // next thing to set, and it shows at the foot at once (the thread's tool's, as soon as the
  // thread holds the chosen tool). A hand-off moves the conversation away: the picker closes.
  const choose = (option: ControlOption | undefined): void => {
    if (option === undefined || option.unavailable !== null || model === null) return;
    if (adding !== undefined) {
      adding.onAdd({ providerId: browsing, modelId: option.id });
    } else if (own) {
      // The same model again changes nothing, its effort included.
      if (option.id !== model.value) {
        const held = ownSets.effort;
        chosen.current = {
          providerId: provider.id,
          modelId: option.id,
          held: held !== null && isModeValue(held, held.value) ? held : null,
        };
      }
      pick(model, option.id);
    } else if (canSwitchProvider) {
      chosen.current = { providerId: browsing, modelId: option.id, held: null };
      onProviderChange?.({ providerId: browsing, modelId: option.id });
    } else {
      onHandOff?.({ providerId: browsing, modelId: option.id });
    }
    close();
  };

  // The slider sets the effort, and what it sets is remembered for this tool and model. A mode
  // is not: it is on for this thread, and the level kept is the one it goes back to.
  const setEffort = (control: SessionControl, id: string): void => {
    chosen.current = null;
    pick(control, id);
    if (model === null || id === control.value || isModeValue(control, id)) return;
    const next = withModelEffort(getSetting('composer.modelEfforts'), provider.id, model.value, id);
    void setSetting('composer.modelEfforts', next);
  };

  // One height per opening: what the picker's own tool needs (never less than the rail, never
  // more than its cap), held while it is open, so a press in the rail changes no size and the
  // rail's marks, centred beside the list, never move under the pointer.
  useLayoutEffect(() => {
    const popup = railBox.current?.parentElement;
    if (popup) popup.style.height = `${popup.offsetHeight}px`;
  }, []);

  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const next = nextPickable(flat, active < 0 ? (step === 1 ? 0 : -1) : active + step, step);
      if (next >= 0) setMoved(next);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(flat[active]);
    }
  };

  // A begun conversation offers the other ready tools beside its own, to go on there in place.
  // Also while a turn runs: that turn finishes where it began, and the conversation's own line
  // says the change comes with the next message.
  const rail = canSwitchProvider
    ? providers
    : [provider, ...(onHandOff === undefined ? [] : otherTools(providers, provider.id))];
  const browsingName = rail.find((entry) => entry.id === browsing)?.name ?? null;
  const effort = own && adding === undefined ? ownSets.effort : null;
  const lastEffort = efforts[provider.id]?.[ownSets.model?.value ?? ''];
  const modelNote = model === null || !own ? null : noteText(noteOf(model, scope));
  // A short list has nothing to search: the field keeps the keyboard and is not drawn.
  const searchable = (model?.options.length ?? 0) > SEARCH_ABOVE;
  let index = -1;

  return (
    <>
      {/*
       * One shape for every tool: the rail (one tool or many), its marks centred, beside the list
       * under the tool's name and, set apart under a hairline, the effort where the tool has one.
       */}
      <div
        ref={railBox}
        className="composer-rail"
        role="tablist"
        aria-orientation="vertical"
        aria-label={s.tools}
      >
        {rail.map((entry) => (
          <ToolTab
            key={entry.id}
            tool={entry}
            selected={entry.id === browsing}
            tipSide="left"
            className="composer-rail-tool"
            onClick={() => {
              if (entry.state === 'ready') {
                setBrowsing(entry.id);
                setQuery('');
                setMoved(null);
                search.current?.focus();
              } else {
                onOpenProviderSettings?.(entry.id);
                close();
              }
            }}
          />
        ))}
      </div>
      <div className="composer-picker-main">
        <div className={searchable ? 'ui-menu-filter' : 'sr-only'}>
          <Icon name="search" />
          <input
            ref={search}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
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
          id={listId}
          role="listbox"
          aria-label={model?.label ?? s.tools}
          className="ui-menu-list composer-picker-list"
        >
          {/* Beside the rail, the list says whose models it holds: no mark reads as one row's. */}
          {browsingName !== null && (
            <div className="ui-menu-label composer-picker-tool">
              {/* The same list for one more run of the request: its first line says so. */}
              {adding === undefined ? browsingName : s.alsoRunOn(browsingName)}
            </div>
          )}
          {modelNote !== null && model !== null && (
            <div className="ui-menu-label">{s.withNote(model.label, modelNote)}</div>
          )}
          {sets === null && loaded !== null && 'error' in loaded && (
            <div className="composer-picker-empty">{s.listFailed(loaded.error)}</div>
          )}
          {(sets === null ? loaded === null : untold(sets)) && (
            <div className="composer-trigger-note">
              <WorkingMark size={14} />
            </div>
          )}
          {model !== null && flat.length === 0 && (
            <div className="composer-picker-empty">{s.noModels}</div>
          )}
          {groups.map((group, at) => {
            const heading = group.recent ? s.recent : group.label;
            return (
              // biome-ignore lint/a11y/useSemanticElements: a fieldset is a form control; this groups options of a listbox
              <div key={heading ?? `rest-${at}`} role="group" aria-label={heading ?? undefined}>
                {at > 0 && heading === null && <div className="ui-menu-sep" />}
                {heading !== null && <div className="ui-menu-label">{heading}</div>}
                {group.options.map((option) => {
                  index += 1;
                  const mine = index;
                  const tip = option.unavailable ?? option.hint;
                  // The check says what the thread uses: another tool's list has none.
                  const chosen = adding === undefined && own && option.id === model?.value;
                  const row = (
                    // biome-ignore lint/a11y/useKeyWithClickEvents: the search field holds the keyboard and picks the active row with Enter
                    <div
                      key={option.id}
                      id={`${listId}-${mine}`}
                      role="option"
                      tabIndex={-1}
                      aria-selected={chosen}
                      aria-disabled={option.unavailable !== null || undefined}
                      className="ui-menu-item"
                      data-option={option.id}
                      data-highlighted={mine === active ? '' : undefined}
                      data-disabled={option.unavailable !== null ? '' : undefined}
                      data-tip={tip === null ? undefined : ''}
                      onMouseMove={
                        mine === active || option.unavailable !== null
                          ? undefined
                          : () => setMoved(mine)
                      }
                      onClick={() => choose(option)}
                    >
                      <span className="ui-label">{option.label}</span>
                      {chosen && (
                        <span className="ui-menu-trail">
                          <Icon name="check" />
                        </span>
                      )}
                    </div>
                  );
                  return tip === null ? (
                    row
                  ) : (
                    <Tooltip key={option.id} label={tip} side="right">
                      {row}
                    </Tooltip>
                  );
                })}
              </div>
            );
          })}
        </div>
        {effort !== null && (
          <EffortSlider
            control={effort}
            scope={scope}
            rest={restingLevel(effort, lastEffort)}
            onPick={setEffort}
          />
        )}
      </div>
    </>
  );
}
