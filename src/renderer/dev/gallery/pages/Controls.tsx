import { useState } from 'react';
import { ProviderMark } from '../../../assets/marks/ProviderMark';
import { Avatar } from '../../../ui/Avatar';
import { Badge, Chip } from '../../../ui/Badge';
import { Button } from '../../../ui/Button';
import { Checkbox } from '../../../ui/Checkbox';
import { ChevronControl } from '../../../ui/ChevronControl';
import { Combobox } from '../../../ui/Combobox';
import { CopyButton } from '../../../ui/CopyButton';
import { IconButton } from '../../../ui/IconButton';
import { Input } from '../../../ui/Input';
import { Keycap } from '../../../ui/Keycap';
import { MenuItem, MenuSeparator } from '../../../ui/Menu';
import { Meter } from '../../../ui/Meter';
import { ProgressRing } from '../../../ui/ProgressRing';
import { RadioGroup } from '../../../ui/RadioGroup';
import { SearchField } from '../../../ui/SearchField';
import { Segmented } from '../../../ui/Segmented';
import { Select } from '../../../ui/Select';
import { Slider } from '../../../ui/Slider';
import { Spinner } from '../../../ui/Spinner';
import { SplitButton } from '../../../ui/SplitButton';
import { Stepper } from '../../../ui/Stepper';
import { Switch } from '../../../ui/Switch';
import { Textarea } from '../../../ui/Textarea';
import { TimeField } from '../../../ui/TimeField';
import { Grid, Page, Section, Specimen } from '../parts';

const MODELS = [
  'claude-opus-4-5',
  'claude-sonnet-4-5',
  'claude-haiku-4-5',
  'gpt-5.1-codex',
  'gpt-5.1-codex-mini',
  'gpt-5.1',
  'grok-code-fast-1',
  'grok-4',
  'gemini-3-pro',
  'gemini-2.5-flash',
  'kimi-k2',
  'qwen3-coder',
].map((name) => ({ value: name, label: name }));

/** The parts of a feed a watch may read: the value first, where it is in the second ink. */
const PARTS = [
  { value: 'match.home', label: 'Harbor City', detail: 'match › home' },
  { value: 'match.score', label: '2 – 1', detail: 'match › score' },
  { value: 'match.minute', label: '67', detail: 'match › minute' },
];

const BRANCHES = [
  'main',
  'develop',
  'feature/login-redirect',
  'feature/settings-search',
  'fix/tray-icon',
  'release/1.4',
].map((name) => ({ value: name, label: name }));

export function Controls() {
  const [on, setOn] = useState(true);
  const [off, setOff] = useState(false);
  const [checks, setChecks] = useState({ a: true, b: false });
  const [radio, setRadio] = useState('ask');
  const [seg2, setSeg2] = useState('split');
  const [seg3, setSeg3] = useState('dark');
  const [seg4, setSeg4] = useState('m');
  const [text, setText] = useState('Fix the login redirect');
  const [note, setNote] = useState('');
  const [volume, setVolume] = useState(62);
  const [count, setCount] = useState(3);
  const [time, setTime] = useState('09:00');
  const [effort, setEffort] = useState<string | null>('high');
  const [part, setPart] = useState<string | null>('match.home');
  const [model, setModel] = useState<string | null>('claude-sonnet-4-5');
  const [branch, setBranch] = useState<string | null>('main');
  const [chips, setChips] = useState(['Shell.tsx', 'tokens.css', 'design.md']);
  const [filter, setFilter] = useState(true);

  return (
    <Page
      title="Controls"
      lead="A control is a word with a chevron, or a glyph. Boxes are for primary actions. Everything here answers to the keyboard and shows its focus ring only then."
    >
      <Section
        title="Button"
        note="primary: one per view · quiet: the default · outline: secondary in dialogs · danger: fills only in a confirm."
      >
        <Grid min={360}>
          <Specimen label="Variants, 32">
            <Button variant="primary">Create thread</Button>
            <Button>Cancel</Button>
            <Button variant="outline">Open folder</Button>
            <Button variant="danger">Delete</Button>
            <Button variant="danger" fill>
              Delete
            </Button>
          </Specimen>
          <Specimen label="Sizes 24 · 28 · 32 · 36">
            <Button variant="primary" size={24}>
              Review
            </Button>
            <Button variant="primary" size={28}>
              Review
            </Button>
            <Button variant="primary" size={32}>
              Review
            </Button>
            <Button variant="primary" size={36}>
              Review
            </Button>
          </Specimen>
          <Specimen label="With a glyph">
            <Button variant="primary" icon="plus">
              New thread
            </Button>
            <Button icon="git-branch">Branch</Button>
            <Button variant="outline" iconEnd="external-link">
              Open
            </Button>
          </Specimen>
          <Specimen label="Disabled · loading">
            <Button variant="primary" disabled>
              Create thread
            </Button>
            <Button disabled>Cancel</Button>
            <Button variant="outline" disabled>
              Open folder
            </Button>
            <Button variant="primary" loading>
              Create thread
            </Button>
            <Button variant="outline" loading>
              Open folder
            </Button>
          </Specimen>
          <Specimen label="Glyph only: square, always with a tooltip">
            <IconButton label="Attach" icon="plus" size={24} />
            <IconButton label="Toggle sidebar" icon="panel-left" shortcut="shell.toggleSidebar" />
            <IconButton label="Settings" icon="settings" size={32} shortcut="settings.open" />
            <IconButton label="Pinned" icon="pin" pressed />
            <IconButton label="More" icon="ellipsis" variant="outline" />
            <IconButton label="Send" icon="arrow-up" variant="primary" />
            <IconButton label="Unavailable" icon="mic" disabled />
            <CopyButton text="feature/login-redirect" />
          </Specimen>
          <Specimen label="Split button: the git action">
            <SplitButton
              menuLabel="More git actions"
              icon="git-commit"
              menu={
                <>
                  <MenuItem icon="git-pull-request">Create pull request</MenuItem>
                  <MenuItem icon="upload">Push</MenuItem>
                  <MenuSeparator />
                  <MenuItem icon="undo">Discard changes</MenuItem>
                </>
              }
            >
              Commit
            </SplitButton>
            <SplitButton
              variant="outline"
              menuLabel="More git actions"
              menu={<MenuItem icon="upload">Push</MenuItem>}
            >
              Commit
            </SplitButton>
          </Specimen>
        </Grid>
      </Section>

      <Section
        title="Chevron control"
        note="A word and a chevron, no box. Model, effort, mode, branch, workspace."
      >
        <Grid min={360}>
          <Specimen label="Word · mark and word · with a detail · glyph only">
            <Select
              look="chevron"
              label="Effort"
              value={effort}
              onValueChange={setEffort}
              options={['low', 'medium', 'high', 'xhigh'].map((value) => ({ value, label: value }))}
            />
            <ChevronControl
              mark={<ProviderMark id="claude" />}
              label="claude-sonnet-4-5"
              detail="high"
            />
            <ChevronControl icon="git-branch" label="main" />
            <ChevronControl mark={<ProviderMark id="codex" />} chevron={false} aria-label="Model" />
          </Specimen>
          <Specimen label="24 · disabled">
            <ChevronControl size={24} icon="folder" label="complot" />
            <ChevronControl size={24} label="Ask before edits" />
            <ChevronControl label="main" icon="git-branch" disabled />
          </Specimen>
          <Specimen label="A value that is itself a state: warning · failure">
            <ChevronControl label="acceptEdits" tone="warn" />
            <ChevronControl label="danger-full-access" tone="bad" />
            <ChevronControl icon="shield" chevron={false} tone="bad" aria-label="Sandbox" />
          </Specimen>
        </Grid>
      </Section>

      <Section title="Choice">
        <Grid min={300}>
          <Specimen label="Switch 30 × 18">
            <Switch label="Off" checked={off} onCheckedChange={setOff} />
            <Switch label="On" checked={on} onCheckedChange={setOn} />
            <Switch label="Disabled" checked={false} onCheckedChange={() => {}} disabled />
            <Switch label="Disabled on" checked onCheckedChange={() => {}} disabled />
          </Specimen>
          <Specimen label="Checkbox 16">
            <Checkbox checked={checks.a} onCheckedChange={(a) => setChecks({ ...checks, a })}>
              Notify when a turn ends
            </Checkbox>
            <Checkbox checked={checks.b} onCheckedChange={(b) => setChecks({ ...checks, b })}>
              Play a sound
            </Checkbox>
            <Checkbox checked={false} indeterminate onCheckedChange={() => {}}>
              Some
            </Checkbox>
            <Checkbox checked onCheckedChange={() => {}} disabled>
              Disabled
            </Checkbox>
          </Specimen>
          <Specimen label="Radio 16">
            <RadioGroup
              label="When a tool wants to edit"
              value={radio}
              onValueChange={setRadio}
              options={[
                { value: 'ask', label: 'Ask every time' },
                { value: 'session', label: 'Allow for this session' },
                { value: 'never', label: 'Never allow', disabled: true },
              ]}
            />
          </Specimen>
          <Specimen label="Segmented 28: two, three, four · pill" column>
            <Segmented
              label="Diff layout"
              value={seg2}
              onValueChange={setSeg2}
              options={[
                { value: 'split', label: 'Split' },
                { value: 'unified', label: 'Unified' },
              ]}
            />
            <Segmented
              label="Theme"
              value={seg3}
              onValueChange={setSeg3}
              options={[
                { value: 'system', label: 'System', icon: 'monitor' },
                { value: 'dark', label: 'Dark', icon: 'moon' },
                { value: 'light', label: 'Light', icon: 'sun' },
              ]}
            />
            <Segmented
              label="Dot size"
              shape="pill"
              value={seg4}
              onValueChange={setSeg4}
              options={[
                { value: 's', label: 'S' },
                { value: 'm', label: 'M' },
                { value: 'l', label: 'L' },
                { value: 'xl', label: 'XL', disabled: true },
              ]}
            />
          </Specimen>
        </Grid>
      </Section>

      <Section
        title="Fields"
        note="An inset well with a hairline. 28 px beside other controls, 32 px with a line to itself in a form. Whatever searches, finds or filters is the one search field: a capsule. Focus strengthens the line and rings the whole field."
      >
        <Grid min={300}>
          <Specimen label="Input 28 · beside a button · 32 in a form" column>
            <Input
              aria-label="Title"
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
            <span className="flex items-center gap-8">
              <Input aria-label="Token" placeholder="Access token" />
              <Button size={28} variant="primary">
                Connect
              </Button>
            </span>
            <Input aria-label="Branch name" size={32} icon="git-branch" placeholder="Branch name" />
          </Specimen>
          <Specimen label="Search field: search, find, filter" column>
            <SearchField aria-label="Search" placeholder="Search threads" />
            <SearchField
              aria-label="Find"
              placeholder="Find"
              defaultValue="total"
              trailing={<Keycap keys="Enter" />}
            />
            <SearchField aria-label="Nothing found" defaultValue="zzz" invalid />
          </Specimen>
          <Specimen label="Invalid · disabled" column>
            <Input aria-label="Folder" defaultValue="C:\missing\folder" invalid />
            <Input aria-label="Disabled" defaultValue="Read only" disabled />
          </Specimen>
          <Specimen label="Textarea: grows with its content" column>
            <Textarea
              aria-label="Note"
              placeholder="Add a note. It grows as you type, then scrolls."
              value={note}
              onChange={(event) => setNote(event.target.value)}
              maxHeight="160px"
            />
            <Textarea
              aria-label="Filled"
              defaultValue={'Keep the query string on redirect.\nCover it with a test.'}
            />
          </Specimen>
          <Specimen label="Slider with a readout · stepper" column>
            <Slider
              label="Intensity"
              value={volume}
              onValueChange={setVolume}
              format={(v) => `${v} %`}
            />
            <Slider label="Disabled" value={30} onValueChange={() => {}} disabled />
            <Stepper
              label="Parallel agents"
              value={count}
              onValueChange={setCount}
              min={1}
              max={8}
            />
          </Specimen>
          <Specimen label="Time field: written as the app writes times · arrows move 15 min" column>
            <TimeField label="Briefing" value={time} onValueChange={setTime} language="en" />
            <TimeField label="Informe" value={time} onValueChange={setTime} language="es" />
          </Specimen>
          <Specimen
            label="Select: well · twelve options get a filter row · a detail after the label"
            column
          >
            <Select
              label="Effort"
              value={effort}
              onValueChange={setEffort}
              options={['low', 'medium', 'high', 'xhigh'].map((value) => ({ value, label: value }))}
            />
            <Select
              label="Model"
              size={32}
              block
              value={model}
              onValueChange={setModel}
              options={MODELS}
            />
            <Select label="Which part" value={part} onValueChange={setPart} options={PARTS} />
            <Select
              label="Empty"
              value={null}
              onValueChange={() => {}}
              options={[]}
              placeholder="Nothing to choose"
              disabled
            />
          </Specimen>
          <Specimen label="Combobox: type to narrow, then pick" column>
            <Combobox
              label="Base branch"
              icon="git-branch"
              placeholder="Base branch"
              value={branch}
              onValueChange={setBranch}
              options={BRANCHES}
            />
          </Specimen>
        </Grid>
      </Section>

      <Section title="Small parts">
        <Grid min={300}>
          <Specimen label="Keycap 18: reads the shortcut registry">
            <Keycap shortcut="shell.toggleSidebar" />
            <Keycap shortcut="shell.commandPalette" />
            <Keycap shortcut="settings.open" />
            <Keycap keys="Ctrl+Shift+Enter" />
            <Keycap keys="Escape" />
            <Keycap keys="ArrowUp" />
          </Specimen>
          <Specimen label="Badge 20: neutral, or a state in its soft form">
            <Badge>12</Badge>
            <Badge tone="warn">Answer</Badge>
            <Badge tone="ok" icon="check">
              Merged
            </Badge>
            <Badge tone="bad">Failed</Badge>
            <Badge tone="busy">Working</Badge>
            <Badge tone="accent">New</Badge>
          </Specimen>
          <Specimen label="Chip 24: added, and can be taken away">
            {chips.map((chip) => (
              <Chip
                key={chip}
                icon="file"
                onRemove={() => setChips(chips.filter((c) => c !== chip))}
              >
                {chip}
              </Chip>
            ))}
            <Chip icon="list-filter" pressed={filter} onClick={() => setFilter(!filter)}>
              Archived
            </Chip>
            {chips.length === 0 && (
              <Button size={24} onClick={() => setChips(['Shell.tsx', 'tokens.css', 'design.md'])}>
                Restore
              </Button>
            )}
          </Specimen>
          <Specimen label="Spinner: twelve steps, ten a second · ring 14 · meter: 46, 92, 5, 0 and an old 64">
            <Spinner label="Loading" />
            <Spinner size={14} />
            <ProgressRing label="Context" value={12} />
            <ProgressRing label="Context" value={62} />
            <ProgressRing label="Context" value={88} tone="warn" />
            <ProgressRing label="Context" value={100} tone="bad" />
            <ProgressRing
              label="Context"
              value={62}
              detail="Context 124,000 of 200,000 tokens · 62 %"
              tooltipSide="top"
            />
            <span className="inline-block w-[120px]">
              <Meter label="Weekly limit" value={46} />
            </span>
            <span className="inline-block w-[120px]">
              <Meter label="Session limit" value={92} tone="warn" />
            </span>
            <span className="inline-block w-[120px]">
              <Meter label="Monthly limit" value={5} />
            </span>
            <span className="inline-block w-[120px]">
              <Meter label="Weekly limit" value={0} />
            </span>
            <span className="inline-block w-[120px]">
              <Meter label="Weekly limit" value={64} stale />
            </span>
          </Specimen>
          <Specimen label="Avatar slot">
            <Avatar size={20} name="Ada Lovelace" />
            <Avatar size={24} name="Grace Hopper" />
            <Avatar size={32} name="Complot" />
            <Avatar size={32} name="Round" shape="circle" />
          </Specimen>
        </Grid>
      </Section>
    </Page>
  );
}
