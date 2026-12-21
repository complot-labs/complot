import { PROVIDER_MARK_IDS, ProviderMark } from '../../../assets/marks/ProviderMark';
import { hasFilled, ICON_NAMES, Icon, type IconName } from '../../../ui/Icon';
import { type MarkedState, StateMark } from '../../../ui/StateMark';
import { Grid, Page, Section, Specimen, Token } from '../parts';

/** The glyphs of the family of states, as the app names them. */
const STATES: readonly (readonly [MarkedState, string])[] = [
  ['todo', 'To do'],
  ['waiting', 'Waiting'],
  ['paused', 'Paused'],
  ['stopped', 'Stopped'],
  ['unread', 'Unread'],
  ['needs', 'Needs you'],
  ['failed', 'Failed'],
  ['done', 'Done'],
];

const FILLED = ICON_NAMES.filter(hasFilled);

const MARK_NAMES: Readonly<Record<string, string>> = {
  claude: 'Claude',
  codex: 'Codex',
  grok: 'Grok',
  opencode: 'OpenCode',
  antigravity: 'Antigravity',
  cursor: 'Cursor',
  github: 'GitHub',
};

export function Icons() {
  return (
    <Page
      title="Icons and marks"
      lead="One icon set through one component, drawn on its own pixel grid: 16, 14 and 12 px are three pictures, each with its lines on whole pixels."
    >
      <Section title="Sizes and color" note="--text-2 at rest, --text on hover or when active.">
        <Grid min={280}>
          <Specimen label="12 · 14 · 16 · 20">
            {[12, 14, 16, 20].map((size) => (
              <span key={size} className="flex items-center gap-8 text-ink-2">
                <Icon name="git-branch" size={size} />
                <Icon name="settings" size={size} />
                <Icon name="folder" size={size} />
                <Icon name="message-square" size={size} />
              </span>
            ))}
          </Specimen>
          <Specimen label="Off · on">
            <span className="flex items-center gap-12">
              {(['panel-right', 'globe', 'file-diff', 'folder-tree', 'mic', 'bot'] as const).map(
                (name) => (
                  <span key={name} className="flex items-center gap-6">
                    <Icon name={name} className="text-ink-2" />
                    <Icon name={name} filled className="text-ink" />
                  </span>
                ),
              )}
            </span>
          </Specimen>
          <Specimen label="In 28 px circles">
            {(['plus', 'x', 'arrow-up', 'chevron-down', 'ellipsis', 'mic'] as const).map((name) => (
              <span
                key={name}
                className="grid size-control-sm place-items-center rounded-full bg-fill-1 text-ink-2"
              >
                <Icon name={name} />
              </span>
            ))}
          </Specimen>
        </Grid>
      </Section>

      <Section
        title="States"
        note="One circle, told apart by shape before color: a ring while something is still to happen, a solid disc once it is settled or asks."
      >
        <Grid min={280}>
          {([12, 14, 16] as const).map((size) => (
            <Specimen key={size} label={`${size}`}>
              {STATES.map(([state, label]) => (
                <span key={state} className="flex items-center gap-6 text-ui text-ink-2">
                  <StateMark state={state} size={size} />
                  {label}
                </span>
              ))}
            </Specimen>
          ))}
        </Grid>
      </Section>

      <Section
        title="Provider marks"
        note="The makers' own shapes and colors, unmodified: the file for the mode, or the full-color one. 14 px inside a 16 px slot. Sources: docs/assets.md."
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
          <Specimen label="20 · 32">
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
            </span>
          </Specimen>
        </Grid>
      </Section>

      <Section
        title={`Filled · ${FILLED.length} glyphs`}
        note="For what is on: a selected tab, a pressed toggle, the page of Settings that shows."
      >
        <GlyphList names={FILLED} filled />
      </Section>

      <Section
        title={`The set · ${ICON_NAMES.length} glyphs`}
        note="16, 14 and 12 px. Draw the one you need in ui/glyphs/."
      >
        <GlyphList names={ICON_NAMES} />
      </Section>
    </Page>
  );
}

function GlyphList({
  names,
  filled = false,
}: {
  readonly names: readonly IconName[];
  readonly filled?: boolean;
}) {
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(212px,1fr))] gap-x-12 gap-y-2">
      {names.map((name) => (
        <li key={name} className="flex h-row min-w-0 items-center gap-8 text-ink-2">
          <Icon name={name} filled={filled} />
          <Icon name={name} size={14} filled={filled} />
          <Icon name={name} size={12} filled={filled} />
          <span className="truncate">
            <Token>{name}</Token>
          </span>
        </li>
      ))}
    </ul>
  );
}
