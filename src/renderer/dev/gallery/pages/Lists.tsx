import { useLayoutEffect, useRef, useState } from 'react';
import { ProviderMark } from '../../../assets/marks/ProviderMark';
import { Badge } from '../../../ui/Badge';
import { Breadcrumb } from '../../../ui/Breadcrumb';
import { Button } from '../../../ui/Button';
import { Collapsible } from '../../../ui/Collapsible';
import { EmptyState } from '../../../ui/EmptyState';
import { watchSteppers } from '../../../ui/equal-steppers';
import { GroupLabel } from '../../../ui/GroupLabel';
import { IconButton } from '../../../ui/IconButton';
import { RelativeTime } from '../../../ui/RelativeTime';
import { List, MiddleTruncate, Row } from '../../../ui/Row';
import { ScrollArea } from '../../../ui/ScrollArea';
import { Segmented } from '../../../ui/Segmented';
import { Select } from '../../../ui/Select';
import { SettingsCard, SettingsRow } from '../../../ui/Settings';
import { Loading, Skeleton } from '../../../ui/Skeleton';
import { Slider } from '../../../ui/Slider';
import { Splitter } from '../../../ui/Splitter';
import { Stepper } from '../../../ui/Stepper';
import { Switch } from '../../../ui/Switch';
import { Tab, TabList, TabPanel, Tabs } from '../../../ui/Tabs';
import { FileTile, PictureTile } from '../../../ui/Tile';
import { Grid, Page, Plate, Section, Specimen } from '../parts';

const NOW = Date.now();
const MIN = 60_000;

const THREADS: readonly { id: string; title: string; ago: number }[] = [
  { id: 'a', title: 'Fix the login redirect after sign-in', ago: 2 * MIN },
  { id: 'b', title: 'Settings search: jump to the row and pulse it', ago: 47 * MIN },
  { id: 'c', title: 'Tray icon disappears after sleep', ago: 5 * 60 * MIN },
  { id: 'd', title: 'Draft the release notes for 1.4', ago: 3 * 24 * 60 * MIN },
];

function SkeletonRows() {
  return (
    <div className="flex flex-col gap-2">
      {['72%', '54%', '64%'].map((width) => (
        <div key={width} className="flex h-row items-center gap-8 px-8">
          <Skeleton shape="circle" width="16px" height="16px" />
          <Skeleton width={width} />
        </div>
      ))}
    </div>
  );
}

const none = (): void => undefined;

/** A picture made here: a shape of one color, on another or on nothing. */
function picture(width: number, height: number, shape: string, ground?: string): string {
  const round = Math.min(width, height) / 4;
  const back = ground === undefined ? '' : `<rect width="100%" height="100%" fill="${ground}"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${back}<rect x="${width * 0.2}" y="${height * 0.2}" width="${width * 0.6}" height="${height * 0.6}" rx="${round}" fill="${shape}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export function Lists() {
  const [selected, setSelected] = useState('a');
  const [tab, setTab] = useState('changes');
  const [rowCount, setRowCount] = useState<'4' | '18' | '60'>('18');
  const [loading, setLoading] = useState(false);
  const [theme, setTheme] = useState<string | null>('dark');
  const [intensity, setIntensity] = useState(60);
  const [sounds, setSounds] = useState(true);
  const [bypass, setBypass] = useState(false);
  const [hours, setHours] = useState(6);
  const [days, setDays] = useState(30);
  const rows = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => (rows.current === null ? undefined : watchSteppers(rows.current)), []);
  const [pane, setPane] = useState(200);

  const load = (ms: number): void => {
    setLoading(true);
    setTimeout(() => setLoading(false), ms);
  };

  return (
    <Page
      title="Lists"
      lead="Rows, labels, truncation, empty and loading states, settings rows, tabs, collapsibles, scroll areas and the splitter."
    >
      <Section
        title="Row and list"
        note="28 px, radius 8. Rest --text-2, hover --fill-1, selected --fill-2 and --text. Up and Down move between rows."
      >
        <Grid min={300}>
          <Specimen label="A sidebar list" column>
            <Plate layer="window" className="w-full p-8">
              <GroupLabel trailing={<Badge>4</Badge>}>Threads</GroupLabel>
              <List label="Threads">
                {THREADS.map((thread) => (
                  <Row
                    key={thread.id}
                    icon="message-square"
                    title={thread.title}
                    selected={thread.id === selected}
                    onClick={() => setSelected(thread.id)}
                    trailing={<RelativeTime date={NOW - thread.ago} />}
                  />
                ))}
                <Row icon="archive" title="Archived thread" disabled onClick={() => {}} />
              </List>
            </Plate>
          </Specimen>
          <Specimen label="Trailing slot: a count, a chip, actions on hover" column>
            <Plate layer="window" className="w-full p-8">
              <List label="Projects">
                <Row
                  icon="folder"
                  title="complot"
                  onClick={() => {}}
                  actions={
                    <>
                      <IconButton label="New thread" icon="plus" size={24} />
                      <IconButton label="More" icon="ellipsis" size={24} />
                    </>
                  }
                />
                <Row
                  leading={<ProviderMark id="claude" />}
                  title="Review the pull request"
                  onClick={() => {}}
                  trailing={<Badge tone="warn">Answer</Badge>}
                />
                <Row
                  icon="git-pull-request"
                  title="Changes in this turn"
                  onClick={() => {}}
                  trailing={
                    <span data-numeric="">
                      <span className="text-diff-add">+40</span>{' '}
                      <span className="text-diff-del">−12</span>
                    </span>
                  }
                />
                <Row icon="file" title="Plain content, not pressable" trailing="12 kB" />
              </List>
            </Plate>
          </Specimen>
          <Specimen label="Middle truncation: both ends stay; the tooltip has the rest" column>
            {[320, 220, 140].map((width) => (
              <div
                key={width}
                className="flex items-center gap-8 text-ui text-ink-2"
                style={{ width, maxWidth: '100%' }}
              >
                <MiddleTruncate text="src/renderer/features/shell/SidePanelFrame.tsx" />
              </div>
            ))}
            <div className="flex w-[180px] max-w-full text-ui text-ink-2">
              <MiddleTruncate text="feature/settings-search-jump-to-row" />
            </div>
            {/* Cut by measure: the tail sits flush after the dots at every width, one pixel apart. */}
            {[230, 229, 228, 227, 226, 225, 224, 223].map((width) => (
              <div
                key={width}
                className="flex text-ui text-ink-2"
                style={{ width, maxWidth: '100%' }}
              >
                <MiddleTruncate text="C:\Users\someone\projects\storefront-mobile\worktrees" />
              </div>
            ))}
          </Specimen>
          <Specimen label="Relative time: live, exact in the tooltip · breadcrumb" column>
            <span className="flex gap-12 text-meta text-ink-3">
              {[
                20_000,
                2 * MIN,
                47 * MIN,
                5 * 60 * MIN,
                3 * 1440 * MIN,
                16 * 1440 * MIN,
                100 * 1440 * MIN,
              ].map((ago) => (
                <RelativeTime key={ago} date={NOW - ago} />
              ))}
            </span>
            <Breadcrumb items={['complot', 'Fix the login redirect after sign-in']} />
          </Specimen>
        </Grid>
      </Section>

      <Section
        title="Empty and loading"
        note="One quiet line and at most one action. A skeleton appears after 200 ms and then stays 400 ms; it does not shimmer."
      >
        <Grid min={300}>
          <Specimen label="Empty surface" column>
            <Plate layer="surface" className="flex h-[176px] w-full">
              <EmptyState
                icon="git-pull-request"
                title="No changes yet"
                line="Edits the agent makes in this thread appear here."
                action={<Button variant="outline">Open the folder</Button>}
              />
            </Plate>
          </Specimen>
          <Specimen label="Empty list" column>
            <Plate layer="window" className="w-full p-8">
              <GroupLabel>Archived</GroupLabel>
              <EmptyState size="sm" line="Threads you archive are kept here." />
            </Plate>
          </Specimen>
          <Specimen label="Skeleton, and the 200 / 400 rule live" column>
            <Plate layer="window" className="w-full p-8">
              <Loading loading={loading} skeleton={<SkeletonRows />}>
                <List label="Loaded">
                  <Row icon="message-square" title="Fix the login redirect after sign-in" />
                  <Row icon="message-square" title="Tray icon disappears after sleep" />
                  <Row icon="message-square" title="Draft the release notes for 1.4" />
                </List>
              </Loading>
            </Plate>
            <div className="flex gap-8">
              <Button variant="outline" size={28} onClick={() => load(120)}>
                Load 120 ms
              </Button>
              <Button variant="outline" size={28} onClick={() => load(300)}>
                300 ms
              </Button>
              <Button variant="outline" size={28} onClick={() => load(1500)}>
                1.5 s
              </Button>
            </div>
          </Specimen>
          <Specimen label="Skeleton, still" column>
            <Plate layer="window" className="w-full p-8">
              <SkeletonRows />
            </Plate>
          </Specimen>
        </Grid>
      </Section>

      <Section
        title="Settings rows"
        note="Label left, control right, 44 px at least. The reset glyph exists only while the value differs from its default. The actions at the end of the rows share the hairline capsule, and the steppers of a page share the widest one's width."
      >
        <div className="flex max-w-[640px] flex-col gap-32" ref={rows}>
          <SettingsCard label="Appearance">
            <SettingsRow
              label="Theme"
              {...(theme === 'system'
                ? {}
                : { onReset: () => setTheme('system'), defaultText: 'System' })}
            >
              {(labelId) => (
                <Select
                  labelledBy={labelId}
                  value={theme}
                  onValueChange={setTheme}
                  options={[
                    { value: 'system', label: 'System' },
                    { value: 'dark', label: 'Dark' },
                    { value: 'light', label: 'Light' },
                  ]}
                />
              )}
            </SettingsRow>
            <SettingsRow
              label="Background intensity"
              {...(intensity === 60 ? {} : { onReset: () => setIntensity(60), defaultText: '60' })}
            >
              {(labelId) => (
                <div className="w-[200px]">
                  <Slider
                    labelledBy={labelId}
                    value={intensity}
                    onValueChange={setIntensity}
                    min={10}
                    max={100}
                  />
                </div>
              )}
            </SettingsRow>
            <SettingsRow label="Play a sound when a turn ends">
              {(labelId) => (
                <Switch labelledBy={labelId} checked={sounds} onCheckedChange={setSounds} />
              )}
            </SettingsRow>
            <SettingsRow
              label="Skip permission prompts"
              helper="The tool edits files and runs commands without asking. Use it only in a folder you can throw away."
            >
              {(labelId) => (
                <Switch labelledBy={labelId} checked={bypass} onCheckedChange={setBypass} />
              )}
            </SettingsRow>
          </SettingsCard>
          {/* The actions at the end of the rows are one shape; a destructive one keeps its color. */}
          <SettingsCard label="Data">
            <SettingsRow label="Settings file">
              {() => (
                <Button size={28} variant="outline">
                  Export
                </Button>
              )}
            </SettingsRow>
            <SettingsRow label="Archived threads">
              {() => (
                <Button size={28} variant="danger">
                  Delete all
                </Button>
              )}
            </SettingsRow>
            <SettingsRow label="Check for updates every">
              {(labelId) => (
                <Stepper
                  labelledBy={labelId}
                  value={hours}
                  onValueChange={setHours}
                  min={1}
                  max={48}
                  unit="hours"
                />
              )}
            </SettingsRow>
            <SettingsRow label="Keep logs for">
              {(labelId) => (
                <Stepper
                  labelledBy={labelId}
                  value={days}
                  onValueChange={setDays}
                  min={1}
                  max={90}
                  unit="days"
                />
              )}
            </SettingsRow>
          </SettingsCard>
        </div>
      </Section>

      <Section title="Tiles">
        <Plate>
          <Specimen label="A wide one, a tall one, an icon, a dark logo, a light logo, a dark picture, a clip, one on its way">
            <PictureTile
              label="Wide"
              src={picture(320, 160, 'royalblue', 'whitesmoke')}
              onPress={none}
            />
            <PictureTile
              label="Tall"
              src={picture(120, 260, 'mediumseagreen', 'black')}
              onPress={none}
            />
            <PictureTile label="Icon" src={picture(32, 32, 'tomato')} onPress={none} />
            <PictureTile label="Dark logo" src={picture(240, 120, 'black')} onPress={none} />
            <PictureTile label="Light logo" src={picture(240, 120, 'whitesmoke')} onPress={none} />
            <PictureTile label="Dark" src={picture(240, 160, 'dimgray', 'black')} onPress={none} />
            <PictureTile
              label="Clip"
              src={picture(320, 180, 'sandybrown', 'steelblue')}
              clip
              length="0:07"
            />
            <PictureTile label="On its way" src={null} />
          </Specimen>
          <Specimen label="Any other file, and one that can be taken out">
            <FileTile label="Invoice" name="Invoice March 2026.pdf" kind="PDF" icon="file-text" />
            <FileTile
              label="Test"
              name="checkout.test.ts"
              kind="TS"
              icon="file"
              onRemove={none}
              removeLabel="Remove"
            />
          </Specimen>
        </Plate>
      </Section>

      <Section title="Tabs, collapsible, scroll area, splitter">
        <Grid min={320}>
          <Specimen label="Tabs: the active one is cut out, nothing slides" column>
            <Tabs value={tab} onValueChange={setTab} className="w-full">
              <TabList label="Side panel">
                <Tab value="changes" icon="git-compare">
                  Changes
                </Tab>
                <Tab value="files" icon="folder-tree">
                  Files
                </Tab>
                <Tab value="terminal" icon="square-terminal">
                  Terminal
                </Tab>
                <Tab value="off" disabled>
                  Browser
                </Tab>
              </TabList>
              {['changes', 'files', 'terminal'].map((value) => (
                <TabPanel key={value} value={value} className="pt-12 text-ui text-ink-3">
                  The {value} panel.
                </TabPanel>
              ))}
            </Tabs>
          </Specimen>
          <Specimen label="Collapsible: height 200 ms, content fades, chevron turns" column>
            <div className="w-full">
              <Collapsible title="6 steps" trailing="1 min 12 s">
                <div className="flex flex-col gap-4 py-6 pl-[18px] text-ui text-ink-3">
                  <span>Read src/auth/redirect.ts</span>
                  <span>Edit src/auth/redirect.ts +12 −3</span>
                  <span>Run pnpm test --filter auth · 4.1 s</span>
                </div>
              </Collapsible>
              <Collapsible title="Thinking" defaultOpen>
                <p className="py-6 pl-[18px] text-ui text-ink-3">
                  The redirect drops the query string because the URL is rebuilt from the path
                  alone.
                </p>
              </Collapsible>
            </div>
          </Specimen>
          <Specimen label="Scroll area: 8 px bars on hover, edges fade" column>
            <Plate layer="window" className="flex h-[168px] w-full">
              <ScrollArea fade className="flex-1" viewportClassName="p-8">
                <List label="Many rows">
                  {Array.from({ length: 18 }, (_, index) => `Thread ${index + 1}`).map((title) => (
                    <Row key={title} icon="message-square" title={title} onClick={() => {}} />
                  ))}
                </List>
              </ScrollArea>
            </Plate>
          </Specimen>
          <Specimen label="Scroll area: the bar follows a list that shrinks or grows" column>
            <div className="flex w-full flex-col gap-8" data-case="scroll-shrink">
              <Plate layer="window" className="flex h-[168px] w-full">
                <ScrollArea fade className="flex-1" viewportClassName="p-8">
                  <List label="Rows that come and go">
                    {Array.from(
                      { length: Number(rowCount) },
                      (_, index) => `Thread ${index + 1}`,
                    ).map((title) => (
                      <Row key={title} icon="message-square" title={title} onClick={() => {}} />
                    ))}
                  </List>
                </ScrollArea>
              </Plate>
              {/* Four rows fit the box: the bar goes. The chosen count shows which list is drawn. */}
              <Segmented
                label="Rows in the list"
                value={rowCount}
                onValueChange={setRowCount}
                options={[
                  { value: '4', label: '4 rows' },
                  { value: '18', label: '18 rows' },
                  { value: '60', label: '60 rows' },
                ]}
              />
            </div>
          </Specimen>
          <Specimen label="Splitter: drag, double-click to reset, arrows when focused" column>
            <Plate layer="surface" className="flex h-[168px] w-full overflow-hidden">
              <div
                className="flex flex-none items-center justify-center text-meta text-ink-3"
                style={{ width: pane }}
              >
                <span data-numeric="">{pane} px</span>
              </div>
              <Splitter
                label="Resize the pane"
                line
                value={pane}
                onValueChange={setPane}
                min={120}
                max={320}
                defaultValue={200}
                snap={[200]}
              />
              <div className="flex min-w-0 flex-1 items-center justify-center text-meta text-ink-3">
                120 – 320 · snaps at 200
              </div>
            </Plate>
          </Specimen>
        </Grid>
      </Section>
    </Page>
  );
}
