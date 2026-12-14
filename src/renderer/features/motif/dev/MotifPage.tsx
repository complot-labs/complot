import { type CSSProperties, useState } from 'react';
import { setSetting, useSetting } from '../../../lib/settings';
import { FACE_COLORS } from '../colors';
import '../motif.css';
import './motif-dev.css';
import { BackdropSection } from './BackdropSection';
import { BenchSection } from './BenchSection';
import { FacesSection } from './FacesSection';
import { IndicatorSection } from './IndicatorSection';
import { MarkSection } from './MarkSection';

const TABS = [
  { id: 'mark', label: 'Mark', Component: MarkSection },
  { id: 'indicator', label: 'Indicator', Component: IndicatorSection },
  { id: 'faces', label: 'Faces', Component: FacesSection },
  { id: 'backdrop', label: 'Backdrop', Component: BackdropSection },
  { id: 'bench', label: 'Bench', Component: BenchSection },
] as const;

type TabId = (typeof TABS)[number]['id'];

/** Black or white, whichever reads better on the color. */
function onColor(hex: string): string {
  const value = Number.parseInt(hex.slice(1), 16);
  const [r, g, b] = [value >> 16, (value >> 8) & 255, value & 255];
  return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? 'black' : 'white';
}

/** `#/dev/motif`: the mark and every piece of the dot-matrix family, with theme and accent switches. */
export function MotifPage() {
  const [tab, setTab] = useState<TabId>('mark');
  const [accent, setAccent] = useState<string | undefined>(undefined);
  const theme = useSetting('appearance.theme');
  const Section = TABS.find((entry) => entry.id === tab)?.Component ?? MarkSection;
  const accentStyle =
    accent === undefined
      ? undefined
      : ({ '--accent': accent, '--on-accent': onColor(accent) } as CSSProperties);

  return (
    <div className="motif-dev flex min-h-full flex-col" style={accentStyle}>
      <header className="sticky top-0 z-10 flex flex-wrap items-center gap-12 bg-surface px-24 py-12 hairline-b">
        <h1 className="text-title font-semibold">Motif</h1>
        <nav className="flex gap-4" aria-label="Sections">
          {TABS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              data-tab={entry.id}
              aria-pressed={entry.id === tab}
              onClick={() => setTab(entry.id)}
              className="h-(--control-h) rounded-md px-8 text-ui text-ink-2 hover:bg-fill-1 aria-pressed:bg-fill-2 aria-pressed:text-ink"
            >
              {entry.label}
            </button>
          ))}
        </nav>
        <div className="min-w-0 flex-1" />
        <div className="flex items-center gap-8">
          {FACE_COLORS.map((color) => (
            <button
              key={color.id}
              type="button"
              title={color.id}
              data-accent={color.id}
              aria-pressed={accent === color.value}
              onClick={() => setAccent(color.value)}
              className="motif-dev-swatch"
              style={{ background: color.value ?? 'var(--text)' }}
            />
          ))}
        </div>
        <div className="flex gap-4">
          {(['dark', 'light'] as const).map((choice) => (
            <button
              key={choice}
              type="button"
              data-theme-choice={choice}
              aria-pressed={theme === choice}
              onClick={() => void setSetting('appearance.theme', choice)}
              className="h-(--control-h) rounded-md px-8 text-ui text-ink-2 hover:bg-fill-1 aria-pressed:bg-fill-2 aria-pressed:text-ink"
            >
              {choice}
            </button>
          ))}
        </div>
      </header>
      <div className="flex-1 p-24" data-section={tab}>
        <Section />
      </div>
    </div>
  );
}
