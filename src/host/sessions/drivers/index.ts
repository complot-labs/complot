import type { DriverLoader } from '../engine/providers';
import { standInLoaders } from './demo/stand-ins';

/**
 * Every driver, by provider id, in display order. APPEND-ONLY: add one line
 * for your driver, keep the others as they are. A driver folder's `index.ts`
 * default-exports a `DriverFactory` (see ../driver.ts) and may export
 * `enabled()` when it exists only in some builds.
 *
 * The demo driver is first so that, when it is switched on for tests and
 * interface work, it is also the one that writes titles: nobody's quota is
 * spent by accident. The release build (`--mode package`) compiles it out.
 */
export const driverLoaders: Readonly<Record<string, DriverLoader>> = {
  ...(import.meta.env.MODE === 'package' ? {} : { demo: () => import('./demo') }),
  claude: () => import('./claude'),
  codex: () => import('./codex').then((module) => ({ default: module.createCodexDriver })),
  grok: () => import('./grok'),
  opencode: () => import('./opencode'),
  antigravity: () => import('./antigravity'),
  cursor: () => import('./cursor'),
  // Tests only: the demo tool in place of the tools `COMPLOT_TEST_STAND_INS` names (in their place in this order).
  ...(import.meta.env.MODE === 'package' ? {} : standInLoaders()),
};
