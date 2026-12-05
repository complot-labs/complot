import { useRef } from 'react';
import { SECTIONS, type Section } from '../../../shared/workspace';
import { useStrings } from '../../lib/i18n';
import { setSetting, useSetting } from '../../lib/settings';
import { shellStrings } from './strings';

/** Code | Agents. Switching swaps the whole workspace. */
export function SectionSwitch() {
  const s = useStrings(shellStrings);
  const active = useSetting('workspace.section');
  const refs = useRef(new Map<Section, HTMLButtonElement>());

  const select = (section: Section, focus: boolean): void => {
    void setSetting('workspace.section', section);
    if (focus) refs.current.get(section)?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label={s.sections}
      className="app-no-drag flex h-(--control-h) items-center gap-2 rounded-full p-2 hairline"
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        const step = event.key === 'ArrowRight' ? 1 : -1;
        const index = (SECTIONS.indexOf(active) + step + SECTIONS.length) % SECTIONS.length;
        const next = SECTIONS[index];
        if (next !== undefined) select(next, true);
      }}
    >
      {SECTIONS.map((section) => {
        const selected = section === active;
        return (
          <button
            key={section}
            ref={(element) => {
              if (element) refs.current.set(section, element);
              else refs.current.delete(section);
            }}
            type="button"
            role="tab"
            id={`section-tab-${section}`}
            aria-selected={selected}
            aria-controls={`section-${section}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => select(section, false)}
            className={`h-full rounded-full px-12 text-ui font-medium ${selected ? 'bg-fill-2 text-ink' : 'text-ink-3 hover:text-ink'}`}
          >
            {s[section]}
          </button>
        );
      })}
    </div>
  );
}
