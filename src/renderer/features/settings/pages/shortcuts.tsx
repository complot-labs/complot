import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { defineStrings } from '../../../../shared/i18n';
import type { BindingOverrides } from '../../../../shared/shortcuts';
import { useLanguage, useStrings } from '../../../lib/i18n';
import { getSetting, setSetting, useSetting } from '../../../lib/settings';
import { type ShortcutDefinition, suspendShortcuts } from '../../../lib/shortcuts';
import { createStore, useStore } from '../../../lib/store';
import { shortcuts } from '../../../registries/shortcuts';
import {
  Badge,
  Button,
  Chip,
  confirm,
  IconButton,
  Input,
  Keycap,
  SettingsCard,
  SettingsRow,
  Tooltip,
} from '../../../ui';
import { settingsDialog } from '../dialog-store';
import { rowDomId } from '../RowView';
import { addLiveEntries, pushEscapeLayer } from '../runtime';
import {
  altGrRisk,
  bindingFromEvent,
  bindingProblem,
  conflictsOf,
  detectLayout,
  entriesOf,
  filterEntries,
  type LayoutId,
  type LayoutMap,
  modifiersOf,
  pruned,
  replaceBinding,
  type ShortcutEntry,
  takenBy,
  withBinding,
} from './shortcuts-model';

const strings = defineStrings({
  en: {
    filter: 'Filter shortcuts',
    findByKeys: 'Find by pressing keys',
    pressKeys: 'Press keys…',
    none: 'None',
    record: (name: string) => `Change the keys for “${name}”`,
    recordTip: 'Click, then press the keys. Backspace leaves it without keys.',
    conflicts: (count: number) => (count === 1 ? '1 conflict' : `${count} conflicts`),
    conflict: 'Conflict',
    alsoUsedBy: (names: string) => `Also used by ${names}`,
    usedBy: (keys: string, names: string) => `${keys} is used by ${names}.`,
    replace: 'Replace',
    keep: 'Cancel',
    needsModifier: 'Add Ctrl or Alt: a plain key would stop you from typing it.',
    altGrTypes: (character: string) =>
      `On this keyboard AltGr with this key types ${character}. The shortcut takes that away.`,
    altGrUnknown: 'Ctrl+Alt is the AltGr key on many keyboards: this may take a character away.',
    resetAll: 'Reset all',
    resetAllTitle: 'Reset every shortcut?',
    resetAllBody: 'Every shortcut goes back to the keys it came with.',
    everywhere: 'Everywhere',
    inSection: (name: string) => `In ${name}`,
    nothing: 'No shortcut matches.',
    list: 'Shortcuts',
  },
  es: {
    filter: 'Filtrar atajos',
    findByKeys: 'Buscar pulsando teclas',
    pressKeys: 'Pulsa las teclas…',
    none: 'Ninguno',
    record: (name: string) => `Cambiar las teclas de «${name}»`,
    recordTip: 'Haz clic y pulsa las teclas. Retroceso lo deja sin teclas.',
    conflicts: (count: number) => (count === 1 ? '1 conflicto' : `${count} conflictos`),
    conflict: 'Conflicto',
    alsoUsedBy: (names: string) => `También lo usa ${names}`,
    usedBy: (keys: string, names: string) => `${keys} lo usa ${names}.`,
    replace: 'Reemplazar',
    keep: 'Cancelar',
    needsModifier: 'Añade Ctrl o Alt: una tecla sola te impediría escribirla.',
    altGrTypes: (character: string) =>
      `En este teclado AltGr con esta tecla escribe ${character}. El atajo lo impide.`,
    altGrUnknown: 'Ctrl+Alt es la tecla AltGr en muchos teclados: puede impedir un carácter.',
    resetAll: 'Restablecer todo',
    resetAllTitle: '¿Restablecer todos los atajos?',
    resetAllBody: 'Cada atajo vuelve a las teclas con las que venía.',
    everywhere: 'En todas partes',
    inSection: (name: string) => `En ${name}`,
    nothing: 'Ningún atajo coincide.',
    list: 'Atajos',
  },
});

const registry: Readonly<Record<string, ShortcutDefinition>> = shortcuts;

function save(next: BindingOverrides): void {
  void setSetting('shortcuts.bindings', pruned(registry, next));
}

/** What the page shows of the list: shared by the title line's tools and the list. */
const view = createStore({ query: '', onlyConflicts: false, findByKeys: false });

// Every shortcut can be found from the search of Settings, by its name and by its keys.
addLiveEntries(() =>
  entriesOf(registry, getSetting('shortcuts.bindings')).map((entry) => ({
    key: `shortcuts/${entry.id}`,
    kind: 'shortcut' as const,
    page: 'shortcuts' as const,
    row: entry.id,
    title: entry.label,
    keys: entry.binding,
  })),
);

/** Which keyboard this is, when the system tells. `undefined`: it does not. */
function useKeyboardLayout(): LayoutId | null | undefined {
  const [layout, setLayout] = useState<LayoutId | null | undefined>(undefined);
  useEffect(() => {
    const keyboard = (
      navigator as Navigator & { keyboard?: { getLayoutMap?: () => Promise<LayoutMap> } }
    ).keyboard;
    if (keyboard?.getLayoutMap === undefined) return;
    let alive = true;
    keyboard
      .getLayoutMap()
      .then((map) => {
        if (alive) setLayout(detectLayout(map));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return layout;
}

function useEntries(): readonly ShortcutEntry[] {
  const overrides = useSetting('shortcuts.bindings');
  return useMemo(() => entriesOf(registry, overrides), [overrides]);
}

/** At the end of the page's title line: the filter, the conflicts and the reset. */
export function ShortcutsTools() {
  const s = useStrings(strings);
  const state = useStore(view);
  const entries = useEntries();
  const overrides = useSetting('shortcuts.bindings');
  const conflicts = useMemo(() => conflictsOf(entries), [entries]);
  const changed = Object.keys(pruned(registry, overrides)).length > 0;
  const field = useRef<HTMLInputElement>(null);

  // No conflict left: the filter that showed only them goes with them.
  useEffect(() => {
    if (conflicts.size === 0 && view.get().onlyConflicts) {
      view.set((previous) => ({ ...previous, onlyConflicts: false }));
    }
  }, [conflicts.size]);

  // While the keys are being listened for, shortcuts stay quiet and Escape only stops the listening.
  useEffect(() => {
    if (!state.findByKeys) return;
    const resume = suspendShortcuts();
    const stop = pushEscapeLayer(() =>
      view.set((previous) => ({ ...previous, findByKeys: false })),
    );
    return () => {
      resume();
      stop();
    };
  }, [state.findByKeys]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (!state.findByKeys) return;
    if (event.key === 'Escape' || event.key === 'Tab') return;
    event.preventDefault();
    event.stopPropagation();
    const binding = bindingFromEvent(event.nativeEvent);
    if (binding === null) return;
    view.set((previous) => ({ ...previous, query: binding, findByKeys: false }));
  };

  return (
    <>
      <Input
        ref={field}
        size={28}
        icon="search"
        fieldClassName="settings-shortcut-filter"
        aria-label={s.filter}
        placeholder={state.findByKeys ? s.pressKeys : s.filter}
        value={state.findByKeys ? '' : state.query}
        data-recording={state.findByKeys ? '' : undefined}
        onChange={(event) => view.set((previous) => ({ ...previous, query: event.target.value }))}
        onKeyDown={onKeyDown}
        onBlur={() => view.set((previous) => ({ ...previous, findByKeys: false }))}
        trailing={
          <IconButton
            label={s.findByKeys}
            icon="keyboard"
            size={24}
            pressed={state.findByKeys}
            tooltipSide="top"
            // Keeps the focus in the field, which is what listens.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              view.set((previous) => ({ ...previous, findByKeys: !previous.findByKeys }));
              field.current?.focus();
            }}
          />
        }
      />
      {conflicts.size > 0 && (
        <Chip
          icon="triangle-alert"
          pressed={state.onlyConflicts}
          onClick={() =>
            view.set((previous) => ({ ...previous, onlyConflicts: !previous.onlyConflicts }))
          }
        >
          {s.conflicts(conflicts.size)}
        </Chip>
      )}
      {changed && (
        <Button
          size={28}
          variant="quiet"
          onClick={() => {
            void confirm({
              title: s.resetAllTitle,
              body: s.resetAllBody,
              confirmLabel: s.resetAll,
            }).then((yes) => {
              if (yes) save({});
            });
          }}
        >
          {s.resetAll}
        </Button>
      )}
    </>
  );
}

interface Pending {
  readonly binding: string;
  readonly others: readonly ShortcutEntry[];
}

function ShortcutRow({
  entry,
  entries,
  clash,
  layout,
}: {
  readonly entry: ShortcutEntry;
  readonly entries: readonly ShortcutEntry[];
  /** The shortcuts that already share its keys. */
  readonly clash: readonly ShortcutEntry[];
  readonly layout: LayoutId | null | undefined;
}) {
  const s = useStrings(strings);
  const language = useLanguage();
  const [recording, setRecording] = useState(false);
  const [held, setHeld] = useState<readonly string[]>([]);
  const [problem, setProblem] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const name = entry.label(language);

  const stop = (): void => {
    setRecording(false);
    setHeld([]);
    setProblem(false);
  };

  // While recording, no shortcut fires and Escape only ends the recording.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `stop` only resets this row's state
  useEffect(() => {
    if (!recording) return;
    const resume = suspendShortcuts();
    const pop = pushEscapeLayer(stop);
    return () => {
      resume();
      pop();
    };
  }, [recording]);
  useEffect(() => {
    if (pending === null) return;
    return pushEscapeLayer(() => setPending(null));
  }, [pending]);

  const apply = (binding: string): void => {
    save(withBinding(registry, getSetting('shortcuts.bindings'), entry.id, binding));
    setPending(null);
    stop();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (!recording) return;
    const plain = !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey;
    if (plain && event.key === 'Tab') {
      stop();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (plain && event.key === 'Escape') {
      stop();
      return;
    }
    if (plain && (event.key === 'Backspace' || event.key === 'Delete')) {
      apply('');
      return;
    }
    const binding = bindingFromEvent(event.nativeEvent);
    if (binding === null) {
      setHeld(modifiersOf(event.nativeEvent));
      return;
    }
    if (bindingProblem(binding) !== null) {
      setProblem(true);
      return;
    }
    const others = takenBy(entries, binding, entry.scope, entry.id);
    if (others.length > 0) {
      setPending({ binding, others });
      stop();
      return;
    }
    apply(binding);
  };

  const risk = altGrRisk(entry.binding, layout);
  const namesOf = (list: readonly ShortcutEntry[]): string =>
    list.map((other) => `“${other.label(language)}”`).join(', ');

  const helper =
    pending !== null ? (
      <span className="settings-shortcut-ask" role="alert">
        <span>{s.usedBy(pending.binding, namesOf(pending.others))}</span>
        <Button
          size={24}
          variant="outline"
          autoFocus
          onClick={() => {
            save(
              replaceBinding(
                registry,
                getSetting('shortcuts.bindings'),
                entry.id,
                pending.binding,
                pending.others.map((other) => other.id),
              ),
            );
            setPending(null);
            button.current?.focus();
          }}
        >
          {s.replace}
        </Button>
        <Button
          size={24}
          variant="quiet"
          onClick={() => {
            setPending(null);
            button.current?.focus();
          }}
        >
          {s.keep}
        </Button>
      </span>
    ) : problem ? (
      <span className="settings-note" data-tone="warn" role="alert">
        {s.needsModifier}
      </span>
    ) : risk !== null ? (
      <span className="settings-note" data-tone="warn">
        {risk.kind === 'types' ? s.altGrTypes(risk.character) : s.altGrUnknown}
      </span>
    ) : undefined;

  return (
    <SettingsRow
      id={rowDomId('shortcuts', entry.id)}
      label={name}
      {...(helper === undefined ? {} : { helper })}
      {...(entry.changed
        ? {
            onReset: () => apply(entry.defaultBinding),
            defaultText: entry.defaultBinding === '' ? s.none : entry.defaultBinding,
          }
        : {})}
    >
      {clash.length > 0 && !recording && (
        <Tooltip label={s.alsoUsedBy(namesOf(clash))} side="top">
          <span className="settings-inline" tabIndex={-1}>
            <Badge tone="warn" icon="triangle-alert">
              {s.conflict}
            </Badge>
          </span>
        </Tooltip>
      )}
      <Tooltip label={s.recordTip} side="top" disabled={recording}>
        <button
          ref={button}
          type="button"
          className="settings-recorder"
          aria-label={s.record(name)}
          data-recording={recording ? '' : undefined}
          onClick={() => {
            if (!recording) {
              setPending(null);
              setRecording(true);
            }
          }}
          onKeyDown={onKeyDown}
          onKeyUp={(event) => {
            if (recording) setHeld(modifiersOf(event.nativeEvent));
          }}
          onBlur={() => {
            if (recording) stop();
          }}
        >
          {recording ? (
            <span className="settings-recorder-text">
              {held.length > 0 ? `${held.join('+')}+…` : s.pressKeys}
            </span>
          ) : entry.binding === '' ? (
            <span className="settings-recorder-text">{s.none}</span>
          ) : (
            <Keycap keys={entry.binding} />
          )}
        </button>
      </Tooltip>
    </SettingsRow>
  );
}

const SECTION_NAMES: Readonly<Record<string, string>> = { code: 'Code', agents: 'Agents' };

/** Every shortcut, grouped by where it works, each with a field that records new keys. */
export function ShortcutsList() {
  const s = useStrings(strings);
  const state = useStore(view);
  const entries = useEntries();
  const layout = useKeyboardLayout();
  const jump = useStore(settingsDialog).jump;
  const conflicts = useMemo(() => conflictsOf(entries), [entries]);

  // Landing on a shortcut from the search: nothing may be filtering it away.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when a row is asked for
  useEffect(() => {
    if (settingsDialog.get().row !== null) {
      view.set({ query: '', onlyConflicts: false, findByKeys: false });
    }
  }, [jump]);

  const shown = filterEntries(entries, state.query).filter(
    (entry) => !state.onlyConflicts || conflicts.has(entry.id),
  );
  const scopes = [...new Set(entries.map((entry) => entry.scope))].sort((a, b) =>
    a === 'global' ? -1 : b === 'global' ? 1 : a.localeCompare(b),
  );
  const groups = scopes
    .map((scope) => ({ scope, rows: shown.filter((entry) => entry.scope === scope) }))
    .filter((group) => group.rows.length > 0);

  if (groups.length === 0) {
    return (
      <div className="ui-settings-card">
        <p className="settings-block settings-note" role="status">
          {s.nothing}
        </p>
      </div>
    );
  }
  return (
    <>
      {groups.map((group) => (
        <SettingsCard
          key={group.scope}
          // One group needs no heading: every shortcut works in the same place.
          {...(scopes.length > 1
            ? {
                label:
                  group.scope === 'global'
                    ? s.everywhere
                    : s.inSection(SECTION_NAMES[group.scope] ?? group.scope),
              }
            : {})}
        >
          {group.rows.map((entry) => (
            <ShortcutRow
              key={entry.id}
              entry={entry}
              entries={entries}
              clash={conflicts.get(entry.id) ?? []}
              layout={layout}
            />
          ))}
        </SettingsCard>
      ))}
    </>
  );
}
