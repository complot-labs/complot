import type { CSSProperties, ReactNode } from 'react';
import { Page, Section, Specimen, Token } from '../parts';

const FACES: readonly { name: string; stack: string; note: string }[] = [
  { name: 'Geist', stack: 'var(--font-stack-default)', note: 'bundled · default' },
  { name: 'Inter', stack: 'var(--font-stack-inter)', note: 'bundled' },
  { name: 'System', stack: 'var(--font-stack-system)', note: 'Segoe UI Variable' },
];

const SIZES = [11, 12, 13, 14] as const;
const WEIGHTS = [400, 500, 600] as const;

/** Real interface strings, the kind that fill the app. */
const LINES: Readonly<Record<(typeof SIZES)[number], string>> = {
  11: 'Review · 3 files changed',
  12: '6 steps · 1 min 12 s · resets 3:45 pm',
  13: 'Fix the login redirect after sign-in',
  14: 'The redirect now keeps the query string, so deep links survive.',
};

const TOKENS: readonly { token: string; spec: string; sample: string; className: string }[] = [
  {
    token: 'micro',
    spec: '11 / 14 · 500',
    sample: 'Ctrl K · 12 · Review',
    className: 'text-micro',
  },
  {
    token: 'meta',
    spec: '12 / 16 · 400',
    sample: 'main · 2 min ago · +40 −12',
    className: 'text-meta',
  },
  {
    token: 'ui',
    spec: '14 / 20 · 400',
    sample: 'Fix the login redirect after sign-in',
    className: 'text-ui',
  },
  {
    token: 'prose',
    spec: '14 / 22 · 400',
    sample: 'The redirect now keeps the query string, so deep links survive.',
    className: 'text-prose',
  },
  {
    token: 'code',
    spec: '12.5 / 19 · mono',
    sample: 'const next = new URL(location.href);',
    className: 'text-code font-code',
  },
  {
    token: 'term',
    spec: '13 / 18 · mono',
    sample: 'pnpm test --filter auth',
    className: 'text-term font-code',
  },
  {
    token: 'title',
    spec: '18 / 24 · 600',
    sample: 'Delete the thread “Fix login”?',
    className: 'text-title',
  },
  { token: 'hero', spec: '22 / 28 · 600', sample: 'What are we building?', className: 'text-hero' },
  { token: 'display', spec: '30 / 36 · 600', sample: 'Complot', className: 'text-display' },
];

function Face({ stack, children }: { readonly stack: string; readonly children: ReactNode }) {
  return (
    <div
      className="flex min-w-0 flex-col gap-16"
      style={{ '--font-ui': stack, fontFamily: 'var(--font-ui)' } as CSSProperties}
    >
      {children}
    </div>
  );
}

function px(size: number): CSSProperties {
  // Fixed pixel sizes on purpose: this block is the crispness check at 100 % scale.
  return { fontSize: `${size}px`, lineHeight: `${Math.round(size * 1.45)}px` };
}

export function Type() {
  return (
    <Page
      title="Type"
      lead="Three faces, the same strings. Read this page at 100 % display scaling: stems, counters and spacing at 11 to 14 px decide the default."
    >
      <Section title="Interface sizes" note="11, 12, 13 and 14 px at 400, 500 and 600.">
        <div className="grid grid-cols-3 gap-x-32 gap-y-24 @max-lg:grid-cols-1">
          {FACES.map(({ name, stack, note }) => (
            <Face key={name} stack={stack}>
              <div className="flex items-baseline gap-8 hairline-b pb-6">
                <span className="text-ui font-semibold text-ink">{name}</span>
                <span className="text-meta text-ink-3">{note}</span>
              </div>
              {SIZES.map((size) => (
                <div key={size} className="flex flex-col gap-2">
                  <Token>{size} px</Token>
                  {WEIGHTS.map((weight) => (
                    <span
                      key={weight}
                      className="truncate text-ink"
                      style={{ ...px(size), fontWeight: weight }}
                    >
                      {LINES[size]}
                    </span>
                  ))}
                  <span className="truncate text-ink-3" style={px(size)}>
                    {LINES[size]}
                  </span>
                </div>
              ))}
              <div className="flex flex-col gap-2">
                <Token>numbers, tabular</Token>
                <span className="text-ink" style={px(13)} data-numeric="">
                  0123456789 · +40 −12 · 62 %
                </span>
                <span className="text-ink" style={px(13)} data-numeric="">
                  1111111111 · 1 min 12 s · 3:45 pm
                </span>
                <span className="text-ink" style={px(12)} data-numeric="">
                  4.1 s · 128k / 200k · v2.14.0
                </span>
              </div>
              <div className="flex flex-col gap-2">
                <Token>glyphs that give a face away</Token>
                <span className="text-ink" style={px(14)}>
                  Il1 O0 rn m · agGQ Rr 3 8 & @ → ·
                </span>
                <span className="text-ink" style={px(13)}>
                  Configuración · ¿Qué construimos? · añadir
                </span>
              </div>
            </Face>
          ))}
        </div>
      </Section>

      <Section title="Mono" note="Geist Mono; the system option uses Cascadia Mono.">
        <div className="grid grid-cols-2 gap-x-32 gap-y-16 @max-lg:grid-cols-1">
          {[
            { name: 'Geist Mono', stack: '"Geist Mono Variable", monospace' },
            { name: 'Cascadia Mono', stack: '"Cascadia Mono", Consolas, monospace' },
          ].map(({ name, stack }) => (
            <div key={name} className="flex min-w-0 flex-col gap-4" style={{ fontFamily: stack }}>
              <span className="font-sans text-meta text-ink-3">{name}</span>
              <span className="truncate text-ink" style={px(12.5)}>
                {'const next = new URL(location.href); // 0O 1lI'}
              </span>
              <span className="truncate text-ink" style={px(13)}>
                {'$ pnpm test --filter auth  ✓ 42 passed (1.8 s)'}
              </span>
              <span className="truncate text-ink-3" style={px(12)}>
                src/renderer/features/shell/Shell.tsx:118
              </span>
              <span className="truncate text-ink" style={{ ...px(13), fontWeight: 600 }}>
                {'=> !== === <= >= -> {} [] () ;: \'" `'}
              </span>
            </div>
          ))}
        </div>
      </Section>

      <Section
        title="Type tokens"
        note="In the face chosen in the toolbar. Sizes are in rem and follow Text size."
      >
        <div className="flex flex-col">
          {TOKENS.map(({ token, spec, sample, className }) => (
            <div
              key={token}
              className="grid grid-cols-[88px_128px_minmax(0,1fr)] items-baseline gap-x-16 py-8 hairline-b @max-compact:grid-cols-1"
            >
              <Token>{token}</Token>
              <Token>{spec}</Token>
              <span className={`truncate text-ink ${className}`}>{sample}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Text colors" note="Content, and one quiet gray.">
        <Specimen label="On the surface" column>
          <span className="text-prose text-ink">--text · what the agent wrote, titles, values</span>
          <span className="text-ui text-ink-2">--text-2 · rows at rest, secondary labels</span>
          <span className="text-ui text-ink-3">
            --text-3 · meta, times, placeholders, idle icons
          </span>
          <span className="text-ui text-ink-4">--text-4 · disabled</span>
          <span className="text-ui text-ink">
            A <a href="#/dev/gallery/type">link to this page</a> inside a sentence, and{' '}
            <code className="rounded-xs bg-fill-1 px-4 text-code">inline code</code>.
          </span>
        </Specimen>
      </Section>
    </Page>
  );
}
