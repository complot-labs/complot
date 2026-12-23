/**
 * Build step: the page the app serves to a paired phone (`src/pocket`).
 *
 * It is the window's own code where the two fit: the same contract, stores and parts, from
 * `src/renderer`. Some modules of the window stand on the desktop shell (the preload's bridge,
 * the host's message port, the settings the host keeps), and two of its parts on a pointer that
 * hovers (tooltips, the viewer of pictures); in this build their places are taken by the page's own
 * (`SEAMS`), so everything above them is shared as it is.
 *
 * It is built with the window, after it, into `out/pocket`: `index.html`, `worker.js`, the icons
 * and `assets/` with a hash in every name. The host serves those files and no others.
 */
import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { build, type InlineConfig, type Plugin } from 'vite';
import { pocketIcons } from '../lib/icon-files.ts';

/** The window's modules the page has its own of, by their path under `src`. */
const SEAMS: Readonly<Record<string, string>> = {
  'renderer/lib/bridge.ts': 'pocket/bridge.ts',
  'renderer/lib/host.ts': 'pocket/host.ts',
  'renderer/lib/settings.ts': 'pocket/settings.ts',
  'renderer/ui/Tooltip.tsx': 'pocket/parts/Tooltip.tsx',
  'renderer/features/thread/media/Viewer.tsx': 'pocket/parts/Viewer.tsx',
};

/** The first moment of the icon, before the page draws itself in the phone's own light or dark. */
const GROUND = '#141414';
const MANIFEST = {
  name: 'Complot',
  short_name: 'Complot',
  display: 'standalone',
  orientation: 'portrait',
  background_color: GROUND,
  theme_color: GROUND,
  icons: [
    { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
};

export interface PocketOptions {
  /** The repository. */
  readonly root: string;
  /** The folder of every build. */
  readonly out: string;
  /** Development pages are compiled in (the stand-in computer). */
  readonly dev: boolean;
}

function seams(root: string): Plugin {
  const src = `${resolve(root, 'src').replaceAll('\\', '/')}/`;
  return {
    name: 'complot-pocket-seams',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (importer === undefined || !source.startsWith('.')) return null;
      const found = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (found === null) return null;
      const path = found.id.replaceAll('\\', '/').split('?')[0] ?? '';
      const own = path.startsWith(src) ? SEAMS[path.slice(src.length)] : undefined;
      // With the slashes the bundler gives a module it finds itself: else it is there twice.
      return own === undefined ? found : `${src}${own}`;
    },
  };
}

/**
 * What makes the page an app of the phone: the icons, drawn from the one mark, and what it is called
 * (the host adds each phone's own start to the manifest, and the page links it once it is paired).
 */
function pageFiles(first: (files: readonly string[]) => void): Plugin {
  return {
    name: 'complot-pocket-files',
    transformIndexHtml: {
      order: 'post',
      handler: () => [
        { tag: 'link', attrs: { rel: 'apple-touch-icon', href: '/icon-180.png' } },
        { tag: 'link', attrs: { rel: 'icon', href: '/icon-192.png' } },
      ],
    },
    generateBundle(_, bundle) {
      for (const { name, data } of pocketIcons()) {
        this.emitFile({ type: 'asset', fileName: name, source: data });
      }
      this.emitFile({
        type: 'asset',
        fileName: 'manifest.webmanifest',
        source: JSON.stringify(MANIFEST, null, 2),
      });
      const page = Object.values(bundle).find(
        (file) => file.type === 'chunk' && file.isEntry && file.name === 'index',
      );
      if (page?.type !== 'chunk') return;
      const code = new Set<string>();
      const visit = (name: string): void => {
        const file = bundle[name];
        if (code.has(name) || file?.type !== 'chunk') return;
        code.add(name);
        for (const next of file.imports) visit(next);
      };
      visit(page.fileName);
      const others = Object.keys(bundle).filter((name) =>
        /^assets\/(?:index-[^/]*\.css|geist(?:-mono)?-latin-wght-normal-[^/]*)$/.test(name),
      );
      first([...code, ...others].map((name) => `/${name}`));
    },
  };
}

export function pocketConfig(
  { root, out, dev }: PocketOptions,
  first: (files: readonly string[]) => void = () => undefined,
): InlineConfig {
  return {
    configFile: false,
    root: resolve(root, 'src/pocket'),
    base: '/',
    publicDir: false,
    plugins: [seams(root), react(), tailwindcss(), pageFiles(first)],
    define: {
      'import.meta.env.COMPLOT_DEV_PAGES': JSON.stringify(dev),
      'import.meta.env.COMPLOT_VERSION': JSON.stringify(''),
      'import.meta.env.COMPLOT_COMMIT': JSON.stringify(''),
    },
    build: {
      outDir: resolve(out, 'pocket'),
      emptyOutDir: true,
      target: ['safari17.4', 'chrome122'],
      minify: true,
      // Nothing inline: the page's policy takes files of its own address only.
      assetsInlineLimit: 0,
      modulePreload: { polyfill: false },
      reportCompressedSize: false,
      chunkSizeWarningLimit: 1500,
      rolldownOptions: {
        input: { index: resolve(root, 'src/pocket/index.html') },
      },
    },
  };
}

/**
 * The page, then its worker: one file at the root that needs no other, told which files the page's
 * first picture is made of so that it can keep them (the page opens with the computer away).
 */
export async function buildPocket(options: PocketOptions): Promise<void> {
  let files: readonly string[] = [];
  const page = pocketConfig(options, (found) => {
    files = found;
  });
  await build({ ...page, logLevel: 'warn' });
  if (files.length === 0) throw new Error('the phone page was built without its files');
  await build({
    configFile: false,
    root: options.root,
    publicDir: false,
    logLevel: 'warn',
    define: { __POCKET_FILES__: JSON.stringify(files) },
    build: {
      outDir: resolve(options.out, 'pocket'),
      emptyOutDir: false,
      target: page.build?.target ?? [],
      minify: true,
      reportCompressedSize: false,
      rolldownOptions: {
        input: { worker: resolve(options.root, 'src/pocket/worker.ts') },
        output: { entryFileNames: '[name].js', codeSplitting: false },
      },
    },
  });
}

/** The page is built when the window's own build is written. */
export function pocketPage(options: PocketOptions): Plugin {
  return {
    name: 'complot-pocket',
    apply: 'build',
    async closeBundle() {
      await buildPocket(options);
    },
  };
}
