import type { ComponentType } from 'react';
import { ReadingDev } from '../features/agents/reading/dev/ReadingDev';
import { BrowserDev } from '../features/browser/BrowserDev';
import { PanelHostDev } from '../features/code/dev/PanelHostDev';
import { GridDev } from '../features/desk/grid/dev/GridDev';
import { DockDev } from '../features/dock/dev/DockDev';
import { MotifPage } from '../features/motif/dev/MotifPage';
import { ServicesPage } from '../features/notify/dev/ServicesPage';
import { SettingsDev } from '../features/settings/dev/SettingsDev';
import { ShipDevPage } from '../features/ship/dev/ShipDevPage';
import { TerminalDevPage } from '../features/terminal/TerminalDevPage';
import { UsageDev } from '../features/usage/dev/UsageDev';
import { UsageLiveDev } from '../features/usage/dev/UsageLiveDev';
import { UsageSwitchDev } from '../features/usage/dev/UsageSwitchDev';
import { ComposerPage } from './composer/ComposerPage';
import { Gallery } from './Gallery';
import {
  GalleryControls,
  GalleryFloating,
  GalleryIcons,
  GalleryLists,
  GalleryMaterial,
  GalleryShell,
  GalleryTokens,
  GalleryType,
} from './gallery/Gallery';
import { StatesPage } from './states/StatesPage';
import { ThreadConversation } from './thread/Conversation';
import { ThreadEmpty } from './thread/EmptyPage';
import {
  ThreadMedia,
  ThreadMediaOpened,
  ThreadMediaRunning,
  ThreadMediaViewer,
} from './thread/MediaPage';
import { ThreadNotices } from './thread/NoticesPage';
import { ThreadRequests } from './thread/RequestsPage';
import { ThreadStream } from './thread/StreamPage';
import { ThreadWork } from './thread/WorkPage';
import { VoicePage } from './voice/VoicePage';

export interface DevPage {
  readonly title: string;
  readonly Component: ComponentType;
}

/**
 * Development-only pages, reachable at `#/dev/<id>` in any build that is not
 * packaged for release. APPEND-ONLY: add one line for your page, keep the
 * others as they are. Text here is for developers and skips i18n.
 */
export const devPages = {
  gallery: { title: 'Gallery', Component: Gallery },
  'gallery/tokens': { title: 'Gallery · Tokens', Component: GalleryTokens },
  'gallery/type': { title: 'Gallery · Type', Component: GalleryType },
  'gallery/icons': { title: 'Gallery · Icons and marks', Component: GalleryIcons },
  'gallery/controls': { title: 'Gallery · Controls', Component: GalleryControls },
  'gallery/floating': { title: 'Gallery · Floating', Component: GalleryFloating },
  'gallery/lists': { title: 'Gallery · Lists', Component: GalleryLists },
  'gallery/shell': { title: 'Gallery · Shell', Component: GalleryShell },
  browser: { title: 'Browser', Component: BrowserDev },
  motif: { title: 'Motif', Component: MotifPage },
  composer: { title: 'Composer', Component: ComposerPage },
  terminal: { title: 'Terminal', Component: TerminalDevPage },
  thread: { title: 'Thread · Conversation', Component: ThreadConversation },
  'thread/work': { title: 'Thread · Work', Component: ThreadWork },
  'thread/stream': { title: 'Thread · Streaming', Component: ThreadStream },
  'thread/requests': { title: 'Thread · Requests', Component: ThreadRequests },
  'thread/notices': { title: 'Thread · Notices and errors', Component: ThreadNotices },
  'thread/empty': { title: 'Thread · Empty', Component: ThreadEmpty },
  voice: { title: 'Voice', Component: VoicePage },
  settings: { title: 'Settings', Component: SettingsDev },
  services: { title: 'App services', Component: ServicesPage },
  'code/panel': { title: 'Code · Stand-in side panel', Component: PanelHostDev },
  'gallery/material': { title: 'Gallery · Material', Component: GalleryMaterial },
  dock: { title: 'Side panel (Code)', Component: DockDev },
  ship: { title: 'Ship', Component: ShipDevPage },
  'thread/media': { title: 'Thread · Pictures and files', Component: ThreadMedia },
  'thread/media/running': { title: 'Thread · Pictures arriving', Component: ThreadMediaRunning },
  'thread/media/opened': { title: 'Thread · Steps opened', Component: ThreadMediaOpened },
  'thread/media/viewer': { title: 'Thread · Viewer', Component: ThreadMediaViewer },
  states: { title: 'States for review', Component: StatesPage },
  'agents/reading': { title: 'Agents · How the work reads', Component: ReadingDev },
  usage: { title: 'Plan usage', Component: UsageDev },
  'usage/live': { title: 'Plan usage · Live', Component: UsageLiveDev },
  'usage/switch': { title: 'Plan usage · One tool at a time', Component: UsageSwitchDev },
  'desk/grid': { title: 'Terminals · The grid', Component: GridDev },
} satisfies Record<string, DevPage>;
