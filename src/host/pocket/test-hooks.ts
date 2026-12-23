/**
 * Tests and development only: this file is not in the release build at all (`index.ts` leaves it
 * out by the build's mode, and `test-hooks.test.ts` builds it that way to see). One of these names
 * a program to run and another an address to trust.
 *
 * - `COMPLOT_TEST_POCKET_ADDRESS`: an address of this computer that stands for the one of the
 *   private network; there is no road then.
 * - `COMPLOT_TEST_TAILSCALE`: a command line (a JSON list) in place of Tailscale's; empty: it is
 *   not installed.
 * - `COMPLOT_TEST_POCKET_PAGES`: another folder with the page's files.
 */
export interface PocketTestHooks {
  readonly address: string | undefined;
  readonly pages: string | undefined;
  /** Absent: Tailscale's own is looked for. */
  readonly command?: () => readonly string[] | null;
}

export function pocketTestHooks(): PocketTestHooks {
  const address = process.env.COMPLOT_TEST_POCKET_ADDRESS;
  const command = process.env.COMPLOT_TEST_TAILSCALE;
  return {
    address:
      address !== undefined && /^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(address)
        ? address
        : undefined,
    pages: process.env.COMPLOT_TEST_POCKET_PAGES,
    ...(command === undefined
      ? {}
      : { command: () => (command === '' ? null : (JSON.parse(command) as string[])) }),
  };
}
