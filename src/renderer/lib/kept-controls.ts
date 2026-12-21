import type { SessionControl } from '../../shared/sessions';

/**
 * The controls last read of a tool for some values, kept across restarts: a composer shows its
 * tool, model and effort from the window's first picture, by the names the tool gave them last,
 * while the tool is asked again a moment later. A model list is kept as its chosen row alone
 * (the fresh list brings the rest). Each user of this keeps its own few under its own name.
 */
export interface KeptControls {
  get(key: string): readonly SessionControl[] | undefined;
  keep(key: string, controls: readonly SessionControl[]): void;
}

function isControls(value: unknown): value is SessionControl[] {
  return (
    Array.isArray(value) &&
    value.every(
      (control) =>
        typeof control === 'object' &&
        control !== null &&
        typeof (control as SessionControl).id === 'string' &&
        Array.isArray((control as SessionControl).options),
    )
  );
}

export function createKeptControls(storageKey: string, kept = 16): KeptControls {
  let lists: Map<string, readonly SessionControl[]> | null = null;

  const read = (): Map<string, readonly SessionControl[]> => {
    if (lists !== null) return lists;
    lists = new Map();
    try {
      const raw = window.localStorage.getItem(storageKey);
      const parsed: unknown = raw === null ? null : JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          if (!Array.isArray(entry) || typeof entry[0] !== 'string') continue;
          if (isControls(entry[1])) lists.set(entry[0], entry[1]);
        }
      }
    } catch {
      // Nothing kept: the first picture waits for the tool.
    }
    return lists;
  };

  return {
    get: (key) => read().get(key),
    keep: (key, controls) => {
      const all = read();
      all.delete(key);
      all.set(
        key,
        controls.map((control) =>
          control.role === 'model'
            ? {
                ...control,
                options: control.options.filter((option) => option.id === control.value),
              }
            : control,
        ),
      );
      while (all.size > kept) {
        const oldest = all.keys().next().value;
        if (oldest === undefined) break;
        all.delete(oldest);
      }
      try {
        window.localStorage.setItem(storageKey, JSON.stringify([...all]));
      } catch {
        // Without storage the names last as long as the window.
      }
    },
  };
}
