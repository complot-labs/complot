/**
 * Watches every top-level window created or shown on this desktop while it runs, with the
 * system's own window events (`SetWinEventHook`, EVENT_OBJECT_CREATE and EVENT_OBJECT_SHOW, out
 * of context, so nothing is injected anywhere). Each window is read when its event arrives:
 * class, title, owning process and its executable, and whether it is visible. A console window,
 * the system terminal's window or a window of a program an update started is what it looks for.
 *
 * Its own check (`control`) shows a 1×1 tool window far off screen and waits to see it, so
 * a watch that saw nothing can say it was looking. Windows only.
 */

export interface SeenWindow {
  /** Milliseconds since the watch began. */
  readonly at: number;
  readonly event: 'create' | 'show';
  readonly className: string;
  readonly title: string;
  readonly pid: number;
  /** The executable's file name, `?` when the process was already gone. */
  readonly exe: string;
  readonly visible: boolean;
}

export interface WindowWatch {
  /** Every window seen so far. */
  readonly seen: readonly SeenWindow[];
  /** Shows a window of its own off screen and resolves whether the watch saw it. */
  control(): Promise<boolean>;
  /** Stops watching; returns every window seen. */
  stop(): readonly SeenWindow[];
}

/** The classes of a console's window and of the system terminal that hosts consoles. */
export const CONSOLE_CLASSES = new Set([
  'ConsoleWindowClass',
  'CASCADIA_HOSTING_WINDOW_CLASS',
  'PseudoConsoleWindow',
]);

/** Programs a console or an update's children run as. */
export const CONSOLE_PROGRAMS = new Set([
  'cmd.exe',
  'conhost.exe',
  'openconsole.exe',
  'windowsterminal.exe',
  'powershell.exe',
  'pwsh.exe',
  'ping.exe',
  'where.exe',
  'npm.exe',
]);

/** A window that would be a console flashing: a console's class, or a console program's window. */
export function isConsoleWindow(window: SeenWindow): boolean {
  return CONSOLE_CLASSES.has(window.className) || CONSOLE_PROGRAMS.has(window.exe.toLowerCase());
}

const EVENT_OBJECT_CREATE = 0x8000;
const EVENT_OBJECT_SHOW = 0x8002;
const GA_ROOT = 2;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;

/** The system calls, bound once per process (a callback type can be declared only once). */
async function bind() {
  const koffi = (await import('koffi')).default;
  const user32 = koffi.load('user32.dll');
  const kernel32 = koffi.load('kernel32.dll');
  const Proc = koffi.proto(
    'void __stdcall WindowWatchEventProc(void *hook, uint32_t event, void *hwnd, int32_t idObject, int32_t idChild, uint32_t thread, uint32_t time)',
  );
  const SetWinEventHook = user32.func(
    'void * __stdcall SetWinEventHook(uint32_t min, uint32_t max, void *module, WindowWatchEventProc *proc, uint32_t pid, uint32_t tid, uint32_t flags)',
  );
  const UnhookWinEvent = user32.func('bool __stdcall UnhookWinEvent(void *hook)');
  const PeekMessageW = user32.func(
    'bool __stdcall PeekMessageW(_Out_ uint8_t *msg, void *hwnd, uint32_t min, uint32_t max, uint32_t remove)',
  );
  const GetAncestor = user32.func('void * __stdcall GetAncestor(void *hwnd, uint32_t flags)');
  const GetClassNameW = user32.func(
    'int __stdcall GetClassNameW(void *hwnd, _Out_ uint16_t *buffer, int size)',
  );
  const GetWindowTextW = user32.func(
    'int __stdcall GetWindowTextW(void *hwnd, _Out_ uint16_t *buffer, int size)',
  );
  const GetWindowThreadProcessId = user32.func(
    'uint32_t __stdcall GetWindowThreadProcessId(void *hwnd, _Out_ uint32_t *pid)',
  );
  const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(void *hwnd)');
  const CreateWindowExW = user32.func(
    'void * __stdcall CreateWindowExW(uint32_t exStyle, str16 className, str16 title, uint32_t style, int x, int y, int width, int height, void *parent, void *menu, void *instance, void *param)',
  );
  const DestroyWindow = user32.func('bool __stdcall DestroyWindow(void *hwnd)');
  const OpenProcess = kernel32.func(
    'void * __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)',
  );
  const CloseHandle = kernel32.func('bool __stdcall CloseHandle(void *handle)');
  const QueryFullProcessImageNameW = kernel32.func(
    'bool __stdcall QueryFullProcessImageNameW(void *handle, uint32_t flags, _Out_ uint16_t *buffer, _Inout_ uint32_t *size)',
  );
  return {
    koffi,
    Proc,
    SetWinEventHook,
    UnhookWinEvent,
    PeekMessageW,
    GetAncestor,
    GetClassNameW,
    GetWindowTextW,
    GetWindowThreadProcessId,
    IsWindowVisible,
    CreateWindowExW,
    DestroyWindow,
    OpenProcess,
    CloseHandle,
    QueryFullProcessImageNameW,
  };
}

let bound: ReturnType<typeof bind> | null = null;

export async function watchWindows(): Promise<WindowWatch> {
  if (process.platform !== 'win32') throw new Error('window events are read on Windows only');
  bound ??= bind();
  const {
    koffi,
    Proc,
    SetWinEventHook,
    UnhookWinEvent,
    PeekMessageW,
    GetAncestor,
    GetClassNameW,
    GetWindowTextW,
    GetWindowThreadProcessId,
    IsWindowVisible,
    CreateWindowExW,
    DestroyWindow,
    OpenProcess,
    CloseHandle,
    QueryFullProcessImageNameW,
  } = await bound;

  const read = (
    fn: (hwnd: unknown, buffer: Uint16Array, size: number) => number,
    hwnd: unknown,
  ) => {
    const buffer = new Uint16Array(256);
    const length = fn(hwnd, buffer, buffer.length);
    return String.fromCharCode(...buffer.subarray(0, length));
  };
  const exeOf = (pid: number): string => {
    const handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
    if (handle === null) return '?';
    try {
      const buffer = new Uint16Array(1024);
      const size = [buffer.length];
      if (!QueryFullProcessImageNameW(handle, 0, buffer, size)) return '?';
      const path = String.fromCharCode(...buffer.subarray(0, size[0]));
      return path.split('\\').pop() ?? path;
    } finally {
      CloseHandle(handle);
    }
  };

  const started = performance.now();
  const seen: SeenWindow[] = [];
  const marker = `complot-window-watch-${process.pid}-${Math.random().toString(36).slice(2)}`;
  let markerSeen = false;
  const callback = koffi.register(
    (_hook: unknown, event: number, hwnd: unknown, idObject: number, idChild: number) => {
      if (idObject !== 0 || idChild !== 0 || hwnd === null) return;
      if (koffi.address(GetAncestor(hwnd, GA_ROOT)) !== koffi.address(hwnd)) return;
      const pid = [0];
      GetWindowThreadProcessId(hwnd, pid);
      const title = read(GetWindowTextW, hwnd);
      if (title === marker) {
        markerSeen = true;
        return;
      }
      seen.push({
        at: Math.round(performance.now() - started),
        event: event === EVENT_OBJECT_CREATE ? 'create' : 'show',
        className: read(GetClassNameW, hwnd),
        title,
        pid: pid[0] ?? 0,
        exe: exeOf(pid[0] ?? 0),
        visible: Boolean(IsWindowVisible(hwnd)),
      });
    },
    koffi.pointer(Proc),
  );
  const hook = SetWinEventHook(EVENT_OBJECT_CREATE, EVENT_OBJECT_SHOW, null, callback, 0, 0, 0);
  if (hook === null) {
    koffi.unregister(callback);
    throw new Error('SetWinEventHook failed');
  }
  // Out-of-context events arrive as messages on this thread: they are read every few ms.
  const message = Buffer.alloc(64);
  const pump = (): void => {
    while (PeekMessageW(message, null, 0, 0, 1)) {
      // Each message read delivers its events to the callback.
    }
  };
  const timer = setInterval(pump, 5);
  let stopped = false;

  return {
    seen,
    async control() {
      markerSeen = false;
      // WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, WS_POPUP | WS_VISIBLE: no taskbar button, no focus,
      // nowhere on any screen.
      const window = CreateWindowExW(
        0x80 | 0x08000000,
        'STATIC',
        marker,
        0x80000000 | 0x10000000,
        -32000,
        -32000,
        1,
        1,
        null,
        null,
        null,
        null,
      );
      if (window === null) return false;
      try {
        const until = performance.now() + 3000;
        while (!markerSeen && performance.now() < until) {
          pump();
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        return markerSeen;
      } finally {
        DestroyWindow(window);
      }
    },
    stop() {
      if (!stopped) {
        stopped = true;
        pump();
        clearInterval(timer);
        UnhookWinEvent(hook);
        koffi.unregister(callback);
      }
      return seen;
    },
  };
}
