import type { ComponentType } from 'react';
import { Gallery } from './Gallery';
import {
  GalleryControls,
  GalleryFloating,
  GalleryIcons,
  GalleryLists,
  GalleryShell,
  GalleryTokens,
  GalleryType,
} from './gallery/Gallery';
import { ThreadConversation } from './thread/Conversation';
import { ThreadEmpty } from './thread/EmptyPage';
import { ThreadNotices } from './thread/NoticesPage';
import { ThreadRequests } from './thread/RequestsPage';
import { ThreadStream } from './thread/StreamPage';
import { ThreadWork } from './thread/WorkPage';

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
  thread: { title: 'Thread · Conversation', Component: ThreadConversation },
  'thread/work': { title: 'Thread · Work', Component: ThreadWork },
  'thread/stream': { title: 'Thread · Streaming', Component: ThreadStream },
  'thread/requests': { title: 'Thread · Requests', Component: ThreadRequests },
  'thread/notices': { title: 'Thread · Notices and errors', Component: ThreadNotices },
  'thread/empty': { title: 'Thread · Empty', Component: ThreadEmpty },
} satisfies Record<string, DevPage>;
