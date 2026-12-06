import { type CSSProperties, type ReactNode, useState } from 'react';
import { setSetting, useSetting } from '../../../lib/settings';
import { Icon } from '../../../ui/Icon';
import { Segmented } from '../../../ui/Segmented';
import { Switch } from '../../../ui/Switch';
import { Page, Section, Token } from '../parts';

/** Lines of code in the thread's own colors: something sharp for the glass to sit over. */
const CODE: readonly (readonly [string, string])[] = [
  ['--syn-keyword', 'export function'],
  ['--text', ' total(items: Item[]): number {'],
  ['--syn-keyword', '  return'],
  ['--text', ' items.reduce((sum, item) => sum + item.price, 0);'],
  ['--text', '}'],
  ['--syn-comment', '// Prices are in cents: nothing here rounds.'],
  ['--syn-keyword', 'const'],
  ['--text', ' receipt = lines.map((line) => line.name + line.price);'],
];

const PROSE = [
  'The build passes. The output is 1.4 MB in total; the largest file is app.js at 0.9 MB.',
  'One warning remains, about an unused callback in the dialog, and it has been there since the dialog was added.',
  'Nothing else changed in this turn: the greeting reads the name it is given, and the tests cover both cases.',
];

/** A bright picture made of the theme's own state colors. */
const PICTURE: CSSProperties = {
  background:
    'radial-gradient(circle at 22% 30%, var(--warn), transparent 46%), radial-gradient(circle at 76% 24%, var(--busy), transparent 52%), radial-gradient(circle at 58% 82%, var(--bad), transparent 50%), linear-gradient(135deg, var(--ok), var(--busy))',
};

/** Something busy to float over: prose, a code block, a bright picture, repeated. */
function Busy() {
  return (
    <div className="th-scope flex flex-col gap-16 px-24 py-24">
      {[0, 1, 2].map((round) => (
        <div key={round} className="flex flex-col gap-16">
          <p className="text-prose text-ink">{PROSE[round]}</p>
          <pre className="rounded-lg bg-inset px-12 py-8 font-code text-code">
            {CODE.map(([color, text], index) => (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list
                key={index}
                style={{ color: `var(${color})` }}
              >
                {text}
                {text.endsWith(';') || text.endsWith('{') || text.endsWith('}') || index === 5
                  ? '\n'
                  : ''}
              </span>
            ))}
          </pre>
          <div className="h-[140px] w-[280px] rounded-lg" style={PICTURE} />
          <p className="text-prose text-ink">{PROSE[(round + 1) % PROSE.length]}</p>
        </div>
      ))}
    </div>
  );
}

/** A window onto the busy backdrop, which scrolls; what floats over it stays. */
function Over({
  children,
  height = 300,
}: {
  readonly children: ReactNode;
  readonly height?: number;
}) {
  return (
    <div
      className="relative overflow-hidden rounded-xl bg-surface hairline"
      style={{ height }}
      data-material-stage=""
    >
      <div className="absolute inset-0 scroll-y" data-material-scroll="">
        <Busy />
      </div>
      <div className="pointer-events-none absolute inset-0 flex flex-wrap content-end items-end gap-12 p-16">
        {children}
      </div>
    </div>
  );
}

function Label({ children }: { readonly children: ReactNode }) {
  return <span className="text-meta text-ink-3">{children}</span>;
}

/**
 * The material: both weights and the bar, each over the same busy backdrop
 * (scroll it). The toolbar's theme and Glass switch this page like any other;
 * the switch here is the same setting.
 */
export function Material() {
  const glass = useSetting('appearance.glass');
  const [side, setSide] = useState<'code' | 'agents'>('code');
  return (
    <Page
      title="Material"
      lead="Everything that floats is one material in two weights. Off, the same surfaces are solid and nothing is blurred."
    >
      <Section title="The switch" note="appearance.glass · Appearance → Window → Glass">
        <div className="flex flex-wrap items-center gap-12">
          <Switch
            checked={glass}
            onCheckedChange={(next) => setSetting('appearance.glass', next)}
            label="Glass"
          />
          <Token>:root[data-glass=&quot;{glass ? 'on' : 'off'}&quot;]</Token>
        </div>
      </Section>

      <Section
        title="Regular"
        note="Floats over content and holds a few controls: the pill, chips, the section switch."
      >
        <Over>
          <div className="pointer-events-auto flex min-w-0 flex-1 basis-full flex-wrap items-end gap-8">
            <span className="th-tasks ui-glass">
              <Icon name="list-checks" size={14} />
              <span className="ui-label">1/3 tasks</span>
            </span>
            <span className="th-furn ui-glass">
              <span className="text-meta text-ink-2">Working · 12s</span>
            </span>
            <Segmented
              shape="pill"
              className="ui-glass"
              label="Sections"
              value={side}
              onValueChange={setSide}
              options={[
                { value: 'code', label: 'Code' },
                { value: 'agents', label: 'Agents' },
              ]}
            />
          </div>
          <div
            className="composer-card ui-glass pointer-events-auto min-w-0 flex-1 basis-full"
            data-specimen="pill"
          >
            <div className="composer-add">
              <span className="composer-glyph">
                <Icon name="plus" />
              </span>
            </div>
            <div className="composer-editor text-prose text-ink-3">Ask anything</div>
            <div className="composer-right">
              <span className="composer-glyph">
                <Icon name="mic" />
              </span>
              <span className="composer-send" data-ready="">
                <Icon name="arrow-up" size={14} />
              </span>
            </div>
          </div>
        </Over>
        <Label>
          <Token>.ui-glass</Token> · body --glass-body · blur --glass-blur · saturate
          --glass-saturate · rim --glass-rim · shadow --drop-pill / --drop-chip
        </Label>
      </Section>

      <Section
        title="Thick"
        note="It is read: menus, popovers, the palette, dialogs, toasts, tooltips. More tint, so text always passes."
      >
        <Over height={340}>
          <div
            className="ui-menu ui-glass pointer-events-auto"
            data-weight="thick"
            data-specimen="menu"
          >
            <div className="ui-menu-item" data-highlighted="">
              <Icon name="paperclip" />
              <span className="ui-label">Attach files</span>
            </div>
            <div className="ui-menu-item">
              <Icon name="image" />
              <span className="ui-label">Attach images</span>
            </div>
            <div className="ui-menu-item">
              <Icon name="at-sign" />
              <span className="ui-label">Mention a file</span>
            </div>
          </div>
          <div
            className="ui-dialog ui-glass pointer-events-auto"
            data-weight="dialog"
            data-specimen="dialog"
            style={{ position: 'relative', width: 300 }}
          >
            <div className="flex flex-col gap-8 p-20">
              <span className="text-ui font-semibold text-ink">Delete the thread?</span>
              <span className="text-ui text-ink-2">
                The conversation and its worktree are deleted. This cannot be undone.
              </span>
            </div>
          </div>
          <div className="ui-toast ui-glass pointer-events-auto" data-weight="thick">
            <span className="ui-label">Copied to the clipboard</span>
          </div>
          <div className="ui-tip ui-glass pointer-events-auto" data-weight="thick">
            Tooltip
          </div>
        </Over>
        <Label>
          <Token>.ui-glass[data-weight=&quot;thick&quot;]</Token> · body --glass-body-thick · shadow
          --drop-pop / --drop-dialog
        </Label>
      </Section>

      <Section
        title="Bar"
        note="A header flush with its card: the surface's own color, no rim. What scrolls under it shows through."
      >
        <div
          className="relative overflow-hidden rounded-xl bg-surface hairline"
          style={{ height: 220 }}
        >
          <div className="absolute inset-0 scroll-y">
            <Busy />
          </div>
          <div
            className="ui-glass absolute inset-x-0 top-0 flex h-[44px] items-center px-16 hairline-b"
            data-weight="bar"
          >
            <span className="text-ui font-medium text-ink">A thread&apos;s title</span>
          </div>
        </div>
        <Label>
          <Token>.ui-glass[data-weight=&quot;bar&quot;]</Token> · body --glass-body-bar
        </Label>
      </Section>
    </Page>
  );
}
