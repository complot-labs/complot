import type { ComponentType } from 'react';
import { BrowserDev } from '../features/browser/BrowserDev';
import { Gallery } from './Gallery';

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
  browser: { title: 'Browser', Component: BrowserDev },
} satisfies Record<string, DevPage>;
