import { ACCENTS } from '../../../../shared/appearance';
import { Grid, Page, Plate, Section, Specimen, Token } from '../parts';

const COLORS: readonly { group: string; tokens: readonly string[] }[] = [
  { group: 'Layers', tokens: ['--bg-window', '--bg-surface', '--bg-raised', '--bg-inset'] },
  {
    group: 'Fills and lines',
    tokens: ['--fill-1', '--fill-2', '--fill-3', '--line', '--line-strong'],
  },
  { group: 'Text', tokens: ['--text', '--text-2', '--text-3', '--text-4'] },
  {
    group: 'Accent',
    tokens: ['--accent', '--on-accent', '--accent-soft', '--accent-text', '--focus', '--selection'],
  },
  {
    group: 'State',
    tokens: [
      '--ok',
      '--bad',
      '--warn',
      '--busy',
      '--ok-soft',
      '--bad-soft',
      '--warn-soft',
      '--busy-soft',
    ],
  },
  {
    group: 'Diff',
    tokens: [
      '--diff-add',
      '--diff-del',
      '--diff-add-bg',
      '--diff-del-bg',
      '--diff-add-word',
      '--diff-del-word',
    ],
  },
];

const RADII = ['xs', 'sm', 'md', 'lg', 'xl', '2xl', '3xl'] as const;
const SMOOTH = ['xl', '2xl', '3xl'] as const;
const SPACE = [2, 4, 6, 8, 12, 16, 20, 24, 32, 40, 48] as const;
const HEIGHTS: readonly (readonly [string, string])[] = [
  ['--h-keycap', 'keycap 18'],
  ['--h-chip', 'badge 20'],
  ['--h-control-xs', 'control 24'],
  ['--h-control-sm', 'control 28'],
  ['--h-row', 'row 28'],
  ['--h-item', 'menu item 30'],
  ['--h-control', 'control 32'],
  ['--h-control-lg', 'control 36'],
  ['--titlebar-h', 'title bar 40'],
  ['--h-header', 'header 44'],
  ['--h-settings-row', 'settings row 44'],
  ['--h-roster-row', 'roster row 52'],
];
const DURATIONS: readonly (readonly [string, string])[] = [
  ['--dur-1', '100 ms · press, exits'],
  ['--dur-tip', '120 ms · tooltip, main crossfade'],
  ['--dur-2', '150 ms · open, color, chevrons'],
  ['--dur-swap', '180 ms · section switch'],
  ['--dur-3', '200 ms · dialogs, panels'],
  ['--dur-4', '300 ms · toasts'],
  ['--spring-snap-dur', '405 ms · drops, snaps'],
  ['--spring-soft-dur', '578 ms · composer height'],
];

function Swatch({ token }: { readonly token: string }) {
  return (
    <div className="flex min-w-0 items-center gap-8">
      <span
        className="size-32 flex-none rounded-md hairline"
        style={{ background: `var(${token})` }}
      />
      <Token>{token}</Token>
    </div>
  );
}

export function Tokens() {
  return (
    <Page
      title="Tokens"
      lead="Every visual value lives in tokens.css. A mode is three seeds — surface, ink, accent — and the rest is mixed from them, so the toolbar above changes all of this live."
    >
      <Section
        title="Color"
        note="Two levels of contrast: content, and one quiet gray for everything secondary."
      >
        {COLORS.map(({ group, tokens }) => (
          <Specimen key={group} label={group} column>
            <div className="grid w-full grid-cols-[repeat(auto-fill,minmax(184px,1fr))] gap-x-16 gap-y-8">
              {tokens.map((token) => (
                <Swatch key={token} token={token} />
              ))}
            </div>
          </Specimen>
        ))}
        <Specimen label="Accent presets">
          {ACCENTS.filter((accent) => accent !== 'custom').map((accent) => (
            <span key={accent} className="flex items-center gap-6 text-meta text-ink-2">
              <span
                className="size-16 rounded-full"
                style={{
                  background: accent === 'mono' ? 'var(--seed-ink)' : `var(--accent-${accent})`,
                }}
              />
              {accent}
            </span>
          ))}
        </Specimen>
      </Section>

      <Section
        title="Layers"
        note="Window, surface, raised. A layer paints once; children separate with a hairline."
      >
        <Plate layer="window" className="p-16">
          <div className="flex flex-wrap items-start gap-16">
            <Token>--bg-window</Token>
            <div className="smooth-xl bg-surface p-16 hairline">
              <div className="flex flex-wrap items-start gap-16">
                <Token>--bg-surface</Token>
                <div className="rounded-md bg-inset px-12 py-8 hairline">
                  <Token>--bg-inset</Token>
                </div>
                <div className="smooth-xl ui-glass px-12 py-8" data-weight="thick">
                  <Token>--bg-raised · --drop-pop</Token>
                </div>
                <div className="smooth-2xl bg-raised px-12 py-8 shadow-dialog">
                  <Token>--shadow-dialog</Token>
                </div>
                <div className="smooth-3xl bg-fill-1 px-12 py-8 shadow-composer hairline">
                  <Token>--shadow-composer</Token>
                </div>
              </div>
            </div>
          </div>
        </Plate>
      </Section>

      <Section title="Shape" note="Radius 12 and up uses a smoothed corner.">
        <Grid min={320}>
          <Specimen label="Radius">
            {RADII.map((name) => (
              <span key={name} className="flex flex-col items-center gap-6">
                <span className="size-48 bg-fill-2" style={{ borderRadius: `var(--r-${name})` }} />
                <Token>{name}</Token>
              </span>
            ))}
          </Specimen>
          <Specimen label="Smoothed (surfaces)">
            {SMOOTH.map((name) => (
              <span key={name} className="flex flex-col items-center gap-6">
                <span
                  className="h-48 w-[72px] bg-fill-2"
                  style={{ borderRadius: `var(--r-${name}-smooth)`, cornerShape: 'squircle' }}
                />
                <Token>{name}</Token>
              </span>
            ))}
            <span className="flex flex-col items-center gap-6">
              <span className="size-48 hairline" />
              <Token>--hair</Token>
            </span>
          </Specimen>
        </Grid>
      </Section>

      <Section
        title="Space and size"
        note="2 · 4 · 6 · 8 · 12 · 16 · 20 · 24 · 32 · 40 · 48. Nothing else."
      >
        <Specimen label="Space">
          <div className="flex items-end gap-8">
            {SPACE.map((step) => (
              <span key={step} className="flex flex-col items-center gap-6">
                <span className="bg-fill-3" style={{ width: step, height: step }} />
                <Token>{step}</Token>
              </span>
            ))}
          </div>
        </Specimen>
        <Specimen label="Heights">
          <div className="flex flex-wrap items-end gap-x-16 gap-y-12">
            {HEIGHTS.map(([token, label]) => (
              <span key={token} className="flex flex-col items-start gap-6">
                <span className="w-48 rounded-xs bg-fill-2" style={{ height: `var(${token})` }} />
                <Token>{label}</Token>
              </span>
            ))}
          </div>
        </Specimen>
      </Section>

      <Section
        title="Motion"
        note="Short, and it explains a change. Hover a bar: it travels for its duration."
      >
        <Grid min={320}>
          <Specimen label="Durations" column>
            {DURATIONS.map(([token, label]) => (
              <div key={token} className="group flex w-full items-center gap-12">
                <span className="relative h-4 w-[120px] flex-none rounded-full bg-fill-2">
                  <span
                    className="absolute top-0 left-0 size-4 rounded-full bg-ink group-hover:translate-x-[116px]"
                    style={{ transition: `translate var(${token}) var(--ease-move)` }}
                  />
                </span>
                <Token>{label}</Token>
              </div>
            ))}
          </Specimen>
          <Specimen label="Easing" column>
            <Token>--ease-out · enter and exit: opacity and scale</Token>
            <Token>--ease-move · things that travel</Token>
            <Token>--spring-snap · drops, snaps</Token>
            <Token>--spring-soft · composer height, pose changes</Token>
            <Token>keyboard and reduced motion: movement off, short fades kept</Token>
          </Specimen>
        </Grid>
      </Section>
    </Page>
  );
}
