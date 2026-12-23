/** Looking at an agent's browser: what page is in front, its pictures, and what the agent does on it. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useWindowVisibility } from '../../renderer/lib/visibility';
import type { PointerState } from '../../shared/layer';
import { POCKET_SCREEN, type PocketPage, type PocketScreen } from '../../shared/pocket';
import type { ScreenFrame } from '../connection';
import { host, useHostStatus } from '../host';
import { road } from '../road/road';
import type { Size } from './glass';
import { Pace } from './pace';

/** While it is only watched, a picture stays this long: the pointer moves by itself meanwhile. */
const WATCHED_MS = 320;
/** The way opened, and the computer has not heard yet that the page is on the screen. */
const AGAIN_MS = 400;

const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

export interface Drawn extends Size {
  readonly tabId: string;
}

export interface Looking {
  /** Undefined: not known yet; null: nothing is open in its browser. */
  readonly page: PocketPage | null | undefined;
  /** What the picture drawn now shows, and of which page; null until there is one. */
  readonly size: Drawn | null;
  readonly pointer: PointerState | null;
  /** Where its pictures are drawn. */
  readonly canvas: (element: HTMLCanvasElement | null) => void;
  /** Its browser cannot be looked at now. */
  readonly failed: boolean;
  /** Asks for pictures of that width from now on. */
  readonly widen: (width: number) => void;
  readonly put: (screen: PocketScreen) => void;
  /** The person did something on the page: what comes of it is to be seen soon. */
  readonly acted: () => void;
  /** The computer did it. */
  readonly heard: () => void;
}

/** A picture on the board it is seen on. */
function paint(board: HTMLCanvasElement, picture: ImageBitmap): void {
  if (board.width !== picture.width || board.height !== picture.height) {
    board.width = picture.width;
    board.height = picture.height;
  }
  board.getContext('2d')?.drawImage(picture, 0, 0);
}

export function useLook(agentId: string, firstWidth: number): Looking {
  const [page, setPage] = useState<PocketPage | null | undefined>(undefined);
  const [size, setSize] = useState<Drawn | null>(null);
  const [pointer, setPointer] = useState<PointerState | null>(null);
  const [failed, setFailed] = useState(false);
  /** The width asked for last, and the one it is seen at. */
  const width = useRef(firstWidth);
  const full = useRef(firstWidth);
  const pace = useRef(new Pace());
  const rest = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const board = useRef<HTMLCanvasElement | null>(null);
  /** The last picture, for a board that comes after it: a page at rest sends no other. */
  const last = useRef<ImageBitmap | null>(null);
  const canvas = useCallback((element: HTMLCanvasElement | null): void => {
    board.current = element;
    if (element !== null && last.current !== null) paint(element, last.current);
  }, []);
  useEffect(
    () => () => {
      last.current?.close();
      last.current = null;
    },
    [],
  );
  const mine = useRef(false);
  mine.current = page?.holder === 'me';
  const tab = page?.tabId ?? null;

  const connected = useHostStatus() === 'connected';
  const shown = useWindowVisibility() === 'visible';
  const live = connected && shown;

  const put = useCallback((screen: PocketScreen): void => {
    setPage(screen.page);
    setFailed(false);
  }, []);
  const ask = useCallback(
    async (again = true): Promise<void> => {
      try {
        const screen = await host.call('pocket.screenLook', { agentId, width: width.current });
        if (screen !== null) put(screen);
      } catch (error) {
        const { code } = error as { readonly code?: unknown };
        if (code === 'pocket.away' && again) {
          await pause(AGAIN_MS);
          return ask(false);
        }
        if (code !== 'disconnected') setFailed(true);
      }
    },
    [agentId, put],
  );

  // Asked for again each time the way opens and the page comes back to the screen; nothing is sent
  // to one that is not looked at.
  useEffect(() => {
    if (!live) return;
    const draw = async (frame: ScreenFrame): Promise<void> => {
      const from = performance.now();
      pace.current.came(from);
      const picture = await createImageBitmap(frame.picture);
      last.current?.close();
      last.current = picture;
      if (board.current !== null) paint(board.current, picture);
      setSize((now) =>
        now?.tabId === frame.tabId && now.width === frame.width && now.height === frame.height
          ? now
          : { tabId: frame.tabId, width: frame.width, height: frame.height },
      );
      if (!mine.current) await pause(WATCHED_MS - (performance.now() - from));
    };
    const off = [
      road.onFrame(draw),
      host.on('pocket.screenChanged', (screen) => {
        if (screen.agentId === agentId) put(screen);
      }),
    ];
    void ask();
    return () => {
      for (const stop of off) stop();
      host
        .call('pocket.screenLook', { agentId: null, width: width.current })
        .catch(() => undefined);
    };
  }, [live, agentId, ask, put]);

  // Where the agent acted last on this page.
  useEffect(() => {
    setPointer(null);
    if (tab === null) return;
    return host.on('pocket.screenActed', ({ tabId, kind, x, y }) => {
      if (tabId !== tab) return;
      setPointer((now) => ({
        kind,
        x: x ?? now?.x ?? null,
        y: y ?? now?.y ?? null,
        field: null,
        n: (now?.n ?? 0) + 1,
        quiet: false,
      }));
    });
  }, [tab]);

  const wide = useCallback(
    (next: number): void => {
      if (next === width.current) return;
      width.current = next;
      if (host.status === 'connected') void ask();
    },
    [ask],
  );
  const rests = useCallback((): void => {
    clearTimeout(rest.current);
    rest.current = setTimeout(() => {
      rest.current = undefined;
      wide(full.current);
    }, pace.current.restMs);
  }, [wide]);
  useEffect(() => () => clearTimeout(rest.current), []);
  const acted = useCallback((): void => {
    pace.current.acted(performance.now());
    wide(pace.current.width(full.current, POCKET_SCREEN.minWidth));
    rests();
  }, [wide, rests]);
  const heard = useCallback((): void => pace.current.heard(), []);
  const widen = useCallback(
    (next: number): void => {
      full.current = Math.min(POCKET_SCREEN.maxWidth, Math.max(POCKET_SCREEN.minWidth, next));
      // While they act it waits for their rest.
      if (rest.current === undefined) wide(full.current);
    },
    [wide],
  );
  return { page, size, pointer, canvas, failed, widen, put, acted, heard };
}
