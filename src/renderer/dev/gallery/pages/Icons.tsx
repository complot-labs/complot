import { PROVIDER_MARK_IDS, ProviderMark } from '../../../assets/marks/ProviderMark';
import { ICON_NAMES, Icon, type IconName } from '../../../ui/Icon';
import { Grid, Page, Section, Specimen, Token } from '../parts';

const NUDGED: readonly IconName[] = [
  'play',
  'send',
  'chevron-down',
  'chevron-up',
  'chevron-right',
  'chevron-left',
  'corner-down-left',
  'reply',
];

const MARK_NAMES: Readonly<Record<string, string>> = {
  claude: 'Claude',
  codex: 'Codex',
  grok: 'Grok',
  opencode: 'opencode',
  antigravity: 'Antigravity',
  github: 'GitHub',
};

export function Icons() {
  return (
    <Page
      title="Icons and marks"
      lead="One icon set through one component. A glyph is 16 px with a one-pixel line; smaller sizes keep that line instead of thinning out."
    >
      <Section title="Sizes and color" note="--text-3 at rest, --text on hover or when active.">
        <Grid min={280}>
          <Specimen label="12 · 14 · 16 · 20">
            {[12, 14, 16, 20].map((size) => (
              <span key={size} className="flex items-center gap-8 text-ink-3">
                <Icon name="git-branch" size={size} />
                <Icon name="settings" size={size} />
                <Icon name="folder" size={size} />
                <Icon name="message-square" size={size} />
              </span>
            ))}
          </Specimen>
          <Specimen label="Rest · active · state">
            <span className="flex items-center gap-12">
              <Icon name="panel-left" className="text-ink-3" />
              <Icon name="panel-left" className="text-ink" />
              <Icon name="circle-check" className="text-ok" />
              <Icon name="circle-alert" className="text-bad" />
              <Icon name="triangle-alert" className="text-warn" />
              <Icon name="loader" className="text-busy" />
            </span>
          </Specimen>
          <Specimen label="Optical nudges, in 28 px boxes">
            {NUDGED.map((name) => (
              <span
                key={name}
                className="grid size-control-sm place-items-center rounded-md text-ink-2 hairline"
              >
                <Icon name={name} />
              </span>
            ))}
          </Specimen>
        </Grid>
      </Section>

      <Section
        title="Provider marks"
        note="The makers' own shapes, unmodified, in the text color. 14 px inside a 16 px slot. Sources: docs/assets.md."
      >
        <Grid min={280}>
          <Specimen label="In a row, 14 px">
            {PROVIDER_MARK_IDS.map((id) => (
              <span key={id} className="flex items-center gap-6 text-ui text-ink-2">
                <ProviderMark id={id} />
                {MARK_NAMES[id]}
              </span>
            ))}
            <span className="flex items-center gap-6 text-ui text-ink-2">
              <ProviderMark id="another-tool" />
              Generic
            </span>
          </Specimen>
          <Specimen label="20 · 32, and the one mark with a color of its own">
            <span className="flex items-center gap-12 text-ink">
              {PROVIDER_MARK_IDS.map((id) => (
                <ProviderMark key={id} id={id} size={20} />
              ))}
              <ProviderMark id="another-tool" size={20} />
            </span>
            <span className="flex items-center gap-16 text-ink">
              {PROVIDER_MARK_IDS.map((id) => (
                <ProviderMark key={id} id={id} size={32} />
              ))}
              <ProviderMark id="claude" size={32} brand />
            </span>
          </Specimen>
        </Grid>
      </Section>

      <Section
        title={`The set · ${ICON_NAMES.length} glyphs`}
        note="Append-only: add the one you need to ui/Icon.tsx."
      >
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(148px,1fr))] gap-x-12 gap-y-2">
          {ICON_NAMES.map((name) => (
            <li key={name} className="flex h-row min-w-0 items-center gap-8 text-ink-2">
              <Icon name={name} />
              <span className="truncate">
                <Token>{name}</Token>
              </span>
            </li>
          ))}
        </ul>
      </Section>
    </Page>
  );
}
