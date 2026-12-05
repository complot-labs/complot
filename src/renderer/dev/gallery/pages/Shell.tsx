import { useState } from 'react';
import { SectionSwitch } from '../../../features/shell/SectionSwitch';
import { PanelToggle, SidePanelFrame } from '../../../features/shell/SidePanelFrame';
import { Breadcrumb } from '../../../ui/Breadcrumb';
import { Button } from '../../../ui/Button';
import { EmptyState } from '../../../ui/EmptyState';
import { IconButton } from '../../../ui/IconButton';
import { Keycap } from '../../../ui/Keycap';
import { Tab, TabList, TabPanel, Tabs } from '../../../ui/Tabs';
import { Page, Plate, Section, Specimen, Token } from '../parts';

const SLOTS: readonly (readonly [string, string])[] = [
  ['sidebar', 'The sidebar, above the foot. It owns its scrolling.'],
  ['sidebarFoot', 'Left of the foot: the usage ring with the account. Settings sits beside it.'],
  ['main', 'The content card.'],
  ['breadcrumb', 'The quiet path in the middle of the title bar.'],
  ['titleTools', 'Right-aligned tools in the title bar.'],
];

const SHORTCUTS = [
  ['shell.toggleSidebar', 'Toggle sidebar'],
  ['shell.showCode', 'Show Code'],
  ['shell.showAgents', 'Show Agents'],
  ['shell.togglePanel', 'Toggle side panel'],
  ['settings.open', 'Settings'],
  ['shell.commandPalette', 'Command palette'],
] as const;

export function ShellPage() {
  const [tab, setTab] = useState('changes');
  return (
    <Page
      title="Shell"
      lead="The window around every screen: title bar, sidebar frame, content card and the side panel inside it. The real thing is the app itself at #/ — this page shows its parts and what a section registers."
    >
      <Section
        title="Title bar parts"
        note="40 px, a drag region except for its controls. The caption buttons are the system's own."
      >
        <Specimen label="Sidebar toggle · section switch · breadcrumb · tools">
          <Plate layer="window" className="flex h-titlebar w-full items-center gap-8 px-8">
            <IconButton label="Toggle sidebar" icon="panel-left" shortcut="shell.toggleSidebar" />
            <SectionSwitch />
            <div className="flex min-w-0 flex-1 justify-center">
              <Breadcrumb items={['complot', 'Fix the login redirect after sign-in']} />
            </div>
            <PanelToggle />
          </Plate>
        </Specimen>
      </Section>

      <Section
        title="Side panel frame"
        note="Inside the card, one hairline from the content. 44 % by default, never under 340 px; a sheet when the card is under 900 px. Narrow the stage to see it."
      >
        <Plate layer="surface" className="flex h-[360px] overflow-hidden">
          {/* One tabs root around the frame: the list sits in the panel head, the panels in its body. */}
          <Tabs value={tab} onValueChange={setTab} className="contents">
            <SidePanelFrame
              label="Review"
              tabs={
                <TabList label="Side panel">
                  <Tab value="changes" icon="git-compare">
                    Changes
                  </Tab>
                  <Tab value="files" icon="folder-tree">
                    Files
                  </Tab>
                </TabList>
              }
              panel={
                <>
                  <TabPanel value="changes" className="flex">
                    <EmptyState icon="git-compare" line="No changes yet." />
                  </TabPanel>
                  <TabPanel value="files" className="flex">
                    <EmptyState icon="folder-tree" line="Open a folder to see its files." />
                  </TabPanel>
                </>
              }
            >
              <header className="flex h-header flex-none items-center gap-8 px-16">
                <span className="min-w-0 flex-1 truncate text-ui font-medium text-ink">
                  Fix the login redirect after sign-in
                </span>
                <PanelToggle />
              </header>
              <EmptyState
                line="The thread lives here. Open the panel with the glyph above."
                action={<Keycap shortcut="shell.togglePanel" />}
              />
            </SidePanelFrame>
          </Tabs>
        </Plate>
      </Section>

      <Section
        title="What a section registers"
        note="shell.registerSection({ id, sidebar, sidebarFoot, main, breadcrumb, titleTools })"
      >
        <div className="flex flex-col">
          {SLOTS.map(([slot, what]) => (
            <div
              key={slot}
              className="grid grid-cols-[120px_minmax(0,1fr)] items-baseline gap-x-16 py-8 hairline-b"
            >
              <Token>{slot}</Token>
              <span className="text-ui text-ink-2">{what}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Shortcuts" note="From the registry; keycaps follow the person's bindings.">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-x-32 gap-y-8">
          {SHORTCUTS.map(([id, label]) => (
            <div key={id} className="flex items-center justify-between gap-12 text-ui text-ink-2">
              {label}
              <Keycap shortcut={id} />
            </div>
          ))}
        </div>
        <div className="flex gap-8">
          <Button variant="outline" onClick={() => window.location.assign('#/')}>
            Open the app shell
          </Button>
        </div>
      </Section>
    </Page>
  );
}
