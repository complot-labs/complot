import { type ReactNode, useRef, useState } from 'react';
import { ProviderMark } from '../../../assets/marks/ProviderMark';
import { Anchored } from '../../../ui/Anchored';
import { Button } from '../../../ui/Button';
import { ChevronControl } from '../../../ui/ChevronControl';
import { ConfirmDialog, confirm } from '../../../ui/ConfirmDialog';
import { ContextMenu } from '../../../ui/ContextMenu';
import { cx } from '../../../ui/cx';
import { Dialog } from '../../../ui/Dialog';
import { Icon } from '../../../ui/Icon';
import { IconButton } from '../../../ui/IconButton';
import { Input } from '../../../ui/Input';
import { Keycap } from '../../../ui/Keycap';
import {
  Menu,
  MenuCheckItem,
  MenuGroup,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
} from '../../../ui/Menu';
import { Popover } from '../../../ui/Popover';
import { commandPalette } from '../../../ui/palette-store';
import { Switch } from '../../../ui/Switch';
import { toast } from '../../../ui/Toast';
import { Tooltip } from '../../../ui/Tooltip';
import { Grid, Page, Section, Specimen } from '../parts';

/** A surface drawn in place, exactly as it floats: the same classes, no positioner. */
function Still({
  children,
  className,
}: {
  readonly children: ReactNode;
  readonly className: string;
}) {
  return (
    <div
      className={cx(className, 'ui-glass')}
      data-weight={className.includes('ui-dialog') ? 'dialog' : 'thick'}
      style={{ position: 'relative', zIndex: 0 }}
      inert
    >
      {children}
    </div>
  );
}

function StillItem({
  icon,
  label,
  trail,
  state,
  tone,
}: {
  readonly icon?: ReactNode;
  readonly label: string;
  readonly trail?: ReactNode;
  readonly state?: 'highlighted' | 'disabled';
  readonly tone?: 'danger';
}) {
  return (
    <div
      className="ui-menu-item"
      data-highlighted={state === 'highlighted' ? '' : undefined}
      data-disabled={state === 'disabled' ? '' : undefined}
      data-tone={tone}
    >
      {icon}
      <span className="ui-label">{label}</span>
      {trail !== undefined && <span className="ui-menu-trail">{trail}</span>}
    </div>
  );
}

const FILES = [
  'App.tsx',
  'Shell.tsx',
  'TitleBar.tsx',
  'SectionSwitch.tsx',
  'SidePanelFrame.tsx',
  'tokens.css',
  'base.css',
  'theme.ts',
  'motion.ts',
  'Button.tsx',
  'Menu.tsx',
  'Dialog.tsx',
];

/** A list a text field drives: it opens as you type and never takes the caret. */
function AnchoredList() {
  const field = useRef<HTMLSpanElement>(null);
  const [typed, setTyped] = useState('');
  return (
    <>
      <span ref={field} className="inline-flex w-[200px]">
        <Input
          size={28}
          aria-label="Type to open the list"
          placeholder="Type to open the list"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
        />
      </span>
      <Anchored open={typed !== ''} anchor={field} side="bottom" onClose={() => setTyped('')}>
        <div className="ui-menu-list" role="listbox" aria-label="Matches">
          {['.ts', '.tsx', '.css'].map((end, index) => (
            <div
              key={end}
              role="option"
              tabIndex={-1}
              aria-selected={index === 0}
              className="ui-menu-item"
              data-highlighted={index === 0 ? '' : undefined}
            >
              <Icon name="file" />
              <span className="ui-label">
                {typed}
                {end}
              </span>
            </div>
          ))}
        </div>
      </Anchored>
    </>
  );
}

export function Floating() {
  const [wrap, setWrap] = useState(true);
  const [access, setAccess] = useState('ask');
  const [minimap, setMinimap] = useState(false);
  const [sort, setSort] = useState('recent');
  const [dialog, setDialog] = useState(false);
  const [destroy, setDestroy] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [notify, setNotify] = useState(true);

  return (
    <Page
      title="Floating"
      lead="One raised layer for everything that floats. Rows are an icon and one short label; explanations live in tooltips. Each surface is drawn still on the left of its group and live on its trigger."
    >
      <Section
        title="Menu"
        note="Radius 12, padding 4, items 30 px. The trailing slot exists only when it changes the click."
      >
        <Grid min={260}>
          <Specimen label="Items · a keycap · a submenu · danger" column>
            <Still className="ui-menu">
              <div className="ui-menu-list">
                <StillItem
                  icon={<Icon name="pencil" />}
                  label="Rename"
                  trail={<Keycap keys="F2" />}
                />
                <StillItem icon={<Icon name="copy" />} label="Duplicate" state="highlighted" />
                <StillItem
                  icon={<Icon name="folder" />}
                  label="Move to"
                  trail={<Icon name="chevron-right" size={12} />}
                />
                <StillItem icon={<Icon name="archive" />} label="Archive" state="disabled" />
                <div className="ui-menu-sep" />
                <StillItem icon={<Icon name="trash" />} label="Delete" tone="danger" />
              </div>
            </Still>
          </Specimen>
          <Specimen label="The current value carries the check" column>
            <Still className="ui-menu">
              <div className="ui-menu-list">
                <StillItem icon={<ProviderMark id="claude" />} label="claude-opus-4-5" />
                <StillItem
                  icon={<ProviderMark id="claude" />}
                  label="claude-sonnet-4-5"
                  trail={<Icon name="check" />}
                />
                <StillItem
                  icon={<ProviderMark id="codex" />}
                  label="gpt-5.1-codex"
                  state="highlighted"
                />
                <StillItem icon={<ProviderMark id="grok" />} label="grok-code-fast-1" />
              </div>
            </Still>
          </Specimen>
          <Specimen label="More than ten items: a filter row" column>
            <Still className="ui-menu">
              <div className="ui-menu-filter">
                <Icon name="search" />
                <input placeholder="Filter files" readOnly />
              </div>
              <div className="ui-menu-list">
                <div className="ui-menu-label">Shell</div>
                <StillItem icon={<Icon name="file-code" />} label="Shell.tsx" state="highlighted" />
                <StillItem icon={<Icon name="file-code" />} label="TitleBar.tsx" />
                <div className="ui-menu-label">Styles</div>
                <StillItem icon={<Icon name="file" />} label="tokens.css" />
              </div>
            </Still>
          </Specimen>
          <Specimen label="Live">
            <Menu
              trigger={
                <Button variant="outline" iconEnd="chevron-down">
                  Thread
                </Button>
              }
            >
              <MenuItem icon="pencil" keys="F2" onSelect={() => toast('Rename')}>
                Rename
              </MenuItem>
              <MenuItem icon="copy">Duplicate</MenuItem>
              <MenuSub icon="folder" label="Move to">
                <MenuItem icon="folder">complot</MenuItem>
                <MenuItem icon="folder">website</MenuItem>
                <MenuSub icon="folder-plus" label="Another project">
                  <MenuItem icon="folder">docs</MenuItem>
                  <MenuItem icon="folder">playground</MenuItem>
                </MenuSub>
              </MenuSub>
              <MenuItem icon="archive" disabled>
                Archive
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon="trash" tone="danger" onSelect={() => setDestroy(true)}>
                Delete
              </MenuItem>
            </Menu>
            <Menu trigger={<ChevronControl icon="sliders" label="View" />}>
              <MenuCheckItem icon="wrap-text" checked={wrap} onCheckedChange={setWrap}>
                Wrap lines
              </MenuCheckItem>
              <MenuCheckItem icon="columns" checked={minimap} onCheckedChange={setMinimap}>
                Side by side
              </MenuCheckItem>
              <MenuSeparator />
              <MenuRadioGroup value={sort} onValueChange={setSort}>
                <MenuRadioItem icon="clock" value="recent">
                  Recent first
                </MenuRadioItem>
                <MenuRadioItem icon="arrow-up-down" value="name">
                  By name
                </MenuRadioItem>
              </MenuRadioGroup>
            </Menu>
            <Menu
              filter
              filterLabel="Filter files"
              trigger={<ChevronControl icon="file" label="Open file" />}
            >
              <MenuGroup label="Files">
                {FILES.map((file) => (
                  <MenuItem key={file} icon="file-code" onSelect={() => toast(file)}>
                    {file}
                  </MenuItem>
                ))}
              </MenuGroup>
            </Menu>
            <Menu
              trigger={
                <ChevronControl
                  label={access}
                  {...(access === 'edits'
                    ? { tone: 'warn' as const }
                    : access === 'never'
                      ? { tone: 'bad' as const }
                      : {})}
                />
              }
            >
              <MenuRadioGroup value={access} onValueChange={setAccess}>
                <MenuRadioItem value="ask">ask</MenuRadioItem>
                <MenuRadioItem value="edits" tone="warn">
                  edits
                </MenuRadioItem>
                <MenuRadioItem value="auto" disabled tip="A row that cannot be picked says why">
                  auto
                </MenuRadioItem>
                <MenuRadioItem value="never" tone="danger">
                  never
                </MenuRadioItem>
              </MenuRadioGroup>
            </Menu>
            <AnchoredList />
            <IconButton label="More" icon="ellipsis" />
            <ContextMenu
              menu={
                <>
                  <MenuItem icon="copy">Copy</MenuItem>
                  <MenuItem icon="clipboard">Paste</MenuItem>
                  <MenuSeparator />
                  <MenuItem icon="external-link">Open in editor</MenuItem>
                </>
              }
            >
              <div className="rounded-md px-12 py-6 text-ui text-ink-3 hairline">
                Context menu: right-click here
              </div>
            </ContextMenu>
          </Specimen>
        </Grid>
      </Section>

      <Section
        title="Tooltip and popover"
        note="A tooltip waits 500 ms; the next ones in the same toolbar are instant."
      >
        <Grid min={260}>
          <Specimen label="Tooltip: meta type, the shortcut as a keycap" column>
            <Still className="ui-tip">
              <span>Toggle sidebar</span>
              <Keycap shortcut="shell.toggleSidebar" />
            </Still>
            <Still className="ui-tip">
              <span>src/renderer/features/shell/SidePanelFrame.tsx</span>
            </Still>
          </Specimen>
          <Specimen label="Popover: pickers and small forms, 360 px at most" column>
            <Still className="ui-popover">
              <div className="ui-popover-title">Notifications</div>
              <div className="flex w-[232px] items-center justify-between gap-16 text-ui text-ink-2">
                When a turn ends
                <Switch label="When a turn ends" checked onCheckedChange={() => {}} />
              </div>
            </Still>
          </Specimen>
          <Specimen label="Live: a toolbar shares one delay">
            <div className="flex items-center gap-2">
              <IconButton label="Attach" icon="paperclip" />
              <IconButton label="Mention a file" icon="at-sign" />
              <IconButton label="Dictate" icon="mic" keys="Ctrl+Shift+M" />
              <Tooltip label="A tooltip on any element">
                <span className="px-8 text-ui text-ink-3">Hover me</span>
              </Tooltip>
            </div>
            <Popover
              title="Notifications"
              trigger={
                <Button variant="outline" icon="bell">
                  Notifications
                </Button>
              }
            >
              <div className="flex w-[232px] flex-col gap-12">
                <div className="flex items-center justify-between gap-16 text-ui text-ink-2">
                  When a turn ends
                  <Switch label="When a turn ends" checked={notify} onCheckedChange={setNotify} />
                </div>
                <Input aria-label="Sound" size={28} placeholder="Sound" />
              </div>
            </Popover>
          </Specimen>
        </Grid>
      </Section>

      <Section
        title="Dialog"
        note="Radius 22 over a scrim, its body nearly solid: nothing behind it shows through as patches. Quiet Cancel, then the primary. A destructive one names what is lost. A toast never draws over it: one raised meanwhile waits until it closes."
      >
        <Grid min={360}>
          <Specimen label="Confirm, destructive" column>
            <Still className="ui-dialog">
              <div className="ui-dialog-head">
                <h3 className="ui-dialog-title">Delete the thread “Fix login redirect”?</h3>
                <p className="ui-dialog-text">
                  Its 14 messages and the worktree fix/login-redirect are removed. This cannot be
                  undone.
                </p>
              </div>
              <div className="ui-dialog-actions">
                <Button size={36}>Cancel</Button>
                <Button size={36} variant="danger" fill>
                  Delete
                </Button>
              </div>
            </Still>
          </Specimen>
          <Specimen label="Live">
            <Button variant="outline" onClick={() => setDialog(true)}>
              Open a dialog
            </Button>
            <Button variant="danger" onClick={() => setDestroy(true)}>
              Delete the thread
            </Button>
            <Button
              onClick={async () => {
                const yes = await confirm({
                  title: 'Discard the changes in 3 files?',
                  body: 'The edits since the last commit are lost.',
                  confirmLabel: 'Discard',
                  danger: true,
                });
                setAnswer(yes ? 'Discarded' : 'Kept');
              }}
            >
              await confirm(…)
            </Button>
            <Button
              onClick={async () => {
                const yes = await confirm({
                  title: 'Switch sandbox to “Full access”?',
                  body: 'The tool acts without asking and can reach outside this folder',
                  confirmLabel: 'Use “Full access”',
                  warn: true,
                });
                setAnswer(yes ? 'Lifted' : 'Kept');
              }}
            >
              await confirm(… warn)
            </Button>
            {answer !== null && <span className="text-meta text-ink-3">{answer}</span>}
          </Specimen>
        </Grid>
        <Dialog
          open={dialog}
          onOpenChange={setDialog}
          title="Name the branch"
          description="The thread starts from main."
          actions={
            <>
              <Button size={36} onClick={() => setDialog(false)}>
                Cancel
              </Button>
              <Button size={36} variant="primary" onClick={() => setDialog(false)}>
                Create branch
              </Button>
            </>
          }
        >
          <Input size={32} aria-label="Branch name" defaultValue="feature/login-redirect" />
        </Dialog>
        <ConfirmDialog
          open={destroy}
          onResolve={(confirmed) => {
            setDestroy(false);
            if (confirmed)
              toast({
                text: 'Thread deleted',
                action: { label: 'Undo', run: () => toast('Restored') },
              });
          }}
          title="Delete the thread “Fix login redirect”?"
          body="Its 14 messages and the worktree fix/login-redirect are removed. This cannot be undone."
          confirmLabel="Delete"
          danger
        />
      </Section>

      <Section
        title="Toast"
        note="One line and one action word, alone in the free middle of the title bar, where nothing is pressed. One at a time: the others wait their turn. Four seconds, a failure ten; two and four while others wait; every one leaves by itself and can be closed; the clock stops under the pointer, in a background window and while a dialog is open."
      >
        <Grid min={340}>
          <Specimen label="Plain · with an action · about something named · an error" column>
            <Still className="ui-toast w-[320px]">
              <span className="ui-toast-text">Branch created</span>
            </Still>
            <Still className="ui-toast w-[320px]">
              <Icon name="check" />
              <span className="ui-toast-text">Thread archived</span>
              <Button size={24}>Undo</Button>
            </Still>
            <Still className="ui-toast w-[320px]">
              <span className="ui-toast-text" data-parts="">
                <span className="ui-toast-about">Explain the retry policy of the queue</span>
                <span>Here is a short answer, with a list and some code</span>
              </span>
              <Button size={24}>Open</Button>
            </Still>
            <div className="ui-toast w-[320px]" data-tone="error" inert>
              <Icon name="circle-alert" />
              <span className="ui-toast-text">Push failed: the remote rejected it</span>
              <Button size={24}>Retry</Button>
              <IconButton label="Close" icon="x" size={24} />
            </div>
          </Specimen>
          <Specimen label="Live">
            <Button variant="outline" onClick={() => toast('Branch created')}>
              Toast
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                toast({
                  text: 'Thread archived',
                  tone: 'ok',
                  action: { label: 'Undo', run: () => toast('Restored') },
                })
              }
            >
              With an action
            </Button>
            <Button
              variant="outline"
              data-toast="about"
              onClick={() =>
                toast({
                  about: 'Write the invoice export for every customer of the March batch',
                  text: 'Merged',
                  tone: 'ok',
                })
              }
            >
              About something named
            </Button>
            <Button
              variant="outline"
              data-toast="about-short"
              onClick={() => toast({ about: 'Fix the form', text: 'Merged', tone: 'ok' })}
            >
              About a short name
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                toast({
                  text: 'Push failed: the remote rejected it',
                  tone: 'error',
                  action: { label: 'Retry', run: () => {} },
                })
              }
            >
              Error
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                for (const n of [1, 2, 3, 4, 5]) toast(`Queued ${n} of 5`);
              }}
            >
              Five at once
            </Button>
          </Specimen>
        </Grid>
      </Section>

      <Section
        title="Command palette"
        note="560 px, 20 % from the top. Features add commands through commandPalette.register(…)."
      >
        <Grid min={420}>
          <Specimen label="Input row, grouped results, keycaps on the right" column>
            <Still className="ui-palette">
              <div className="ui-palette-input">
                <Icon name="search" />
                <input placeholder="Type a command" defaultValue="side" readOnly />
              </div>
              <div className="ui-palette-list">
                <div className="ui-menu-label">View</div>
                <div className="ui-palette-item" data-active="">
                  <Icon name="panel-left" />
                  <span className="ui-label">Toggle sidebar</span>
                  <Keycap shortcut="shell.toggleSidebar" />
                </div>
                <div className="ui-palette-item">
                  <Icon name="panel-right" />
                  <span className="ui-label">Toggle side panel</span>
                  <Keycap shortcut="shell.togglePanel" />
                </div>
                <div className="ui-menu-label">App</div>
                <div className="ui-palette-item">
                  <Icon name="settings" />
                  <span className="ui-label">Settings</span>
                  <Keycap shortcut="settings.open" />
                </div>
              </div>
            </Still>
          </Specimen>
          <Specimen label="Live">
            <Button variant="outline" icon="command" onClick={() => commandPalette.open()}>
              Open the palette
            </Button>
            <Keycap shortcut="shell.commandPalette" />
          </Specimen>
        </Grid>
      </Section>
    </Page>
  );
}
