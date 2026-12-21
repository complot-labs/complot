/**
 * Keys posted to one window as real window messages (WM_CHAR): they go where Windows and
 * Chromium send keys, to whatever holds the keyboard in that window, and never to another
 * program. Nothing is typed on the screen.
 */
import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import type { ElectronApplication } from '@playwright/test';

const POSTER = `
Add-Type -Namespace KeysPost -Name Win -MemberDefinition '[DllImport("user32.dll")] public static extern bool PostMessageW(System.IntPtr h, uint m, System.IntPtr w, System.IntPtr l);'
$h = [IntPtr]::new([Int64]$env:POST_HWND)
[Console]::Out.WriteLine('ready')
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $p = $line.Split(' ')
  if ($p[0] -ne 'char') { break }
  $code = [int][char]$p[1]
  for ($i = 0; $i -lt [int]$p[2]; $i++) {
    [void][KeysPost.Win]::PostMessageW($h, 0x0102, [IntPtr]$code, [IntPtr]1)
    Start-Sleep -Milliseconds ([int]$p[3])
  }
  [Console]::Out.WriteLine('done')
}
`;

/** The app's main window handle, as the poster names it. */
export function windowHandle(app: ElectronApplication): Promise<string> {
  return app.evaluate(({ BrowserWindow }) => {
    const handle = BrowserWindow.getAllWindows()[0]?.getNativeWindowHandle();
    return handle === undefined ? '0' : handle.readBigUInt64LE(0).toString();
  });
}

export class KeyPoster {
  readonly #child: ChildProcessWithoutNullStreams;
  readonly #waiting: ((line: string) => void)[] = [];
  #buffer = '';

  constructor(hwnd: string) {
    this.#child = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        Buffer.from(POSTER, 'utf16le').toString('base64'),
      ],
      { env: { ...process.env, POST_HWND: hwnd }, windowsHide: true },
    );
    this.#child.stdout.on('data', (chunk: Buffer) => {
      this.#buffer += chunk.toString();
      let at = this.#buffer.indexOf('\n');
      while (at >= 0) {
        const line = this.#buffer.slice(0, at).trim();
        this.#buffer = this.#buffer.slice(at + 1);
        this.#waiting.shift()?.(line);
        at = this.#buffer.indexOf('\n');
      }
    });
  }

  #next(): Promise<string> {
    return new Promise((done) => this.#waiting.push(done));
  }

  ready(): Promise<string> {
    return this.#next();
  }

  /** Posts `count` of one character, one every `everyMs`; resolves when the last is posted. */
  type(char: string, count: number, everyMs: number): Promise<string> {
    const done = this.#next();
    this.#child.stdin.write(`char ${char} ${count} ${everyMs}\n`);
    return done;
  }

  /** Ends the poster it started (by its own handle, never by name). */
  stop(): void {
    this.#child.stdin.write('quit\n');
    this.#child.stdin.end();
    if (this.#child.pid !== undefined && this.#child.exitCode === null) {
      setTimeout(() => this.#child.kill(), 2000).unref();
    }
  }
}
