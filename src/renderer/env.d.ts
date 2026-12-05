/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** True in every build except the one that is packaged for release (see electron.vite.config.ts). */
  readonly COMPLOT_DEV_PAGES: boolean;
}
