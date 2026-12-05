/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** True in every build except the one that is packaged for release (see electron.vite.config.ts). */
  readonly COMPLOT_DEV_PAGES: boolean;
  /** The app's version and the commit it was built from (Settings → About). Absent outside a build. */
  readonly COMPLOT_VERSION?: string;
  readonly COMPLOT_COMMIT?: string;
  /** The packages the app is built with, and the license each one declares. */
  readonly COMPLOT_PACKAGES?: readonly {
    readonly name: string;
    readonly version: string;
    readonly license: string;
  }[];
}
