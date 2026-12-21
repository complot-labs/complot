/**
 * What a page tab of the side panel remembers when it is a thread's preview.
 * The preview is an ordinary page tab with one mark in its state; while its
 * web project has no server, it also holds what the one press starts. Light
 * on purpose: the page tab's kind reads it on every look.
 */

export interface PreviewStartInfo {
  readonly root: string;
  readonly name: string;
  readonly script: string;
  readonly command: string;
}

export interface PreviewTabState {
  /** This page tab is the thread's preview. */
  readonly preview: boolean;
  /** No server answers: the tab offers the project's own script. Null otherwise. */
  readonly start: PreviewStartInfo | null;
  /** The terminal the one press started the server in. */
  readonly sessionId: string | null;
}

const text = (value: unknown, max = 4000): string | null =>
  typeof value === 'string' && value !== '' && value.length <= max ? value : null;

export function readPreviewTab(state: Readonly<Record<string, unknown>>): PreviewTabState {
  const raw = state.previewStart;
  let start: PreviewStartInfo | null = null;
  if (typeof raw === 'object' && raw !== null) {
    const value = raw as Record<string, unknown>;
    const root = text(value.root);
    const name = text(value.name, 200);
    const script = text(value.script, 200);
    const command = text(value.command);
    if (root !== null && name !== null && script !== null && command !== null) {
      start = { root, name, script, command };
    }
  }
  return {
    preview: state.preview === true,
    start,
    sessionId: text(state.previewSession, 200),
  };
}

/** The tab shows the one press instead of a page: a preview whose project has no server. */
export function showsStart(state: Readonly<Record<string, unknown>>): boolean {
  const tab = readPreviewTab(state);
  return tab.preview && tab.start !== null && typeof state.url !== 'string';
}
