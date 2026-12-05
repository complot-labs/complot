import type { DriverLoader } from '../engine/providers';

/**
 * Every driver, by provider id, in display order. APPEND-ONLY: add one line
 * for your driver, keep the others as they are. A driver folder's `index.ts`
 * default-exports a `DriverFactory` (see ../driver.ts) and may export
 * `enabled()` when it exists only in some builds.
 *
 * The demo driver is first so that, when it is switched on for tests and
 * interface work, it is also the one that writes titles: nobody's quota is
 * spent by accident. It is never present in a packaged build.
 */
export const driverLoaders: Readonly<Record<string, DriverLoader>> = {
  demo: () => import('./demo'),
  claude: () => import('./claude'),
};
