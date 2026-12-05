import type { ComponentType } from 'react';
import { TerminalDevPage } from '../features/terminal/TerminalDevPage';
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
  terminal: { title: 'Terminal', Component: TerminalDevPage },
} satisfies Record<string, DevPage>;
