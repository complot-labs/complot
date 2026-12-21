/**
 * The project's bundle made ready before a device asks for it. Expo Go downloads the bundle with
 * a short wait between bytes, and a dev server sends nothing while it builds: a project's first
 * build on a busy computer outlasts that wait, and Expo Go then shows its own "Failed to download
 * remote update" instead of the app (seen with a large app, and with a small one under load).
 * Asked here first, in the same words Expo Go uses (the server's manifest for Android, then the
 * bundle it names), the server builds once and keeps it; the device's own request is then served
 * from what is built.
 */

/** The longest a first build is waited for; past it the device is sent to the project anyway. */
export const WARM_MS = 10 * 60_000;

/**
 * Asks the dev server on `port` for its Android bundle and reads it to the end. True when the
 * whole bundle came; false when the server did not answer as an Expo server does (the device is
 * opened all the same, and says what it finds).
 */
export async function warmBundle(port: number, ms = WARM_MS): Promise<boolean> {
  const base = `http://127.0.0.1:${port}`;
  const signal = AbortSignal.timeout(ms);
  try {
    const manifest = await fetch(`${base}/`, {
      headers: { accept: 'application/json', 'expo-platform': 'android' },
      signal,
    });
    if (!manifest.ok) return false;
    const body = (await manifest.json()) as { launchAsset?: { url?: unknown } } | null;
    const url = body?.launchAsset?.url;
    if (typeof url !== 'string') return false;
    // Only the path is taken: the bundle is asked of the same server, whatever host it names.
    const named = new URL(url, base);
    const bundle = await fetch(`${base}${named.pathname}${named.search}`, { signal });
    if (!bundle.ok || bundle.body === null) return false;
    const reader = bundle.body.getReader();
    for (;;) {
      const { done } = await reader.read();
      if (done) return true;
    }
  } catch {
    return false;
  }
}
