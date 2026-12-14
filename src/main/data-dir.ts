/**
 * Which data folder a start may use, decided before Electron is asked for anything.
 *
 * The installed app has one folder of its own. A development start has none by default: it
 * must be given one (`COMPLOT_DATA_DIR`), as every test and script does, or ask for the
 * shared development folder on purpose. A start that does neither is refused before a
 * window, the host or the database exist, so a command run by mistake never opens, migrates
 * or runs the agents of a folder somebody uses.
 */

/** Set to `1` to use the shared development folder on purpose. Read only when unpackaged. */
export const DEV_DEFAULT_DATA = 'COMPLOT_DEV_DEFAULT_DATA';

export type DataDirChoice =
  | { readonly kind: 'given'; readonly dir: string }
  | { readonly kind: 'default'; readonly name: 'ComplotDesktop' | 'ComplotDesktop-dev' }
  | { readonly kind: 'refused'; readonly why: string };

export function chooseDataDir(
  env: Readonly<Record<string, string | undefined>>,
  isPackaged: boolean,
): DataDirChoice {
  const given = env.COMPLOT_DATA_DIR;
  if (given !== undefined && given !== '') return { kind: 'given', dir: given };
  if (isPackaged) return { kind: 'default', name: 'ComplotDesktop' };
  // Read by its own name right under the packaged test: the release check looks for both together.
  if (env.COMPLOT_DEV_DEFAULT_DATA === '1') return { kind: 'default', name: 'ComplotDesktop-dev' };
  return {
    kind: 'refused',
    why:
      'Complot did not start: a development start needs a data folder of its own. ' +
      'Set COMPLOT_DATA_DIR to a folder, or set ' +
      `${DEV_DEFAULT_DATA}=1 to use the shared development folder on purpose.`,
  };
}
