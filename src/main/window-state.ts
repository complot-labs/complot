import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type BrowserWindow, type Rectangle, screen } from 'electron';

export interface WindowState {
  readonly bounds?: Rectangle;
  readonly maximized: boolean;
}

const DEFAULT_SIZE = { width: 1200, height: 800 };
export const MIN_SIZE = { width: 420, height: 520 };

/**
 * Remembers the main window's normal bounds and maximized state in
 * `<dataDir>/window-state.json`. This is window geometry, owned by main and
 * read before the host is up, so it lives outside the database.
 */
export class WindowStateFile {
  readonly #file: string;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(dataDir: string) {
    this.#file = join(dataDir, 'window-state.json');
  }

  load(): WindowState {
    try {
      const raw: unknown = JSON.parse(readFileSync(this.#file, 'utf8'));
      if (typeof raw !== 'object' || raw === null) return { maximized: false };
      const { bounds, maximized } = raw as { bounds?: unknown; maximized?: unknown };
      const valid = isRectangle(bounds) && isOnScreen(bounds) ? bounds : undefined;
      return { maximized: maximized === true, ...(valid ? { bounds: valid } : {}) };
    } catch {
      return { maximized: false };
    }
  }

  /** Initial BrowserWindow geometry for a loaded state. */
  static geometry(state: WindowState): Partial<Rectangle> & { width: number; height: number } {
    if (state.bounds === undefined) return { ...DEFAULT_SIZE };
    return {
      ...state.bounds,
      width: Math.max(state.bounds.width, MIN_SIZE.width),
      height: Math.max(state.bounds.height, MIN_SIZE.height),
    };
  }

  /** Saves on move/resize (debounced) and right before the window goes away. */
  track(window: BrowserWindow): void {
    const schedule = (): void => {
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => this.save(window), 400);
    };
    window.on('resize', schedule);
    window.on('move', schedule);
    window.on('maximize', schedule);
    window.on('unmaximize', schedule);
    window.on('close', () => this.save(window));
  }

  save(window: BrowserWindow): void {
    clearTimeout(this.#timer);
    if (window.isDestroyed() || window.isMinimized()) return;
    const state: WindowState = {
      bounds: window.getNormalBounds(),
      maximized: window.isMaximized(),
    };
    try {
      writeFileSync(`${this.#file}.tmp`, JSON.stringify(state));
      renameSync(`${this.#file}.tmp`, this.#file);
    } catch {
      // Losing the geometry is harmless; never fail a close over it.
    }
  }
}

function isRectangle(value: unknown): value is Rectangle {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Record<string, unknown>;
  return ['x', 'y', 'width', 'height'].every((k) => Number.isFinite(r[k]));
}

function isOnScreen(bounds: Rectangle): boolean {
  const area = screen.getDisplayMatching(bounds).workArea;
  const overlapX =
    Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);
  const overlapY =
    Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y);
  return overlapX >= 120 && overlapY >= 40;
}
