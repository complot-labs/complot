/**
 * The person's keys and presses as real window messages posted to one window of the app's own
 * (WM_CHAR, WM_LBUTTONDOWN/UP): they go where Windows and Chromium send them, to whatever holds
 * the keyboard, and are never typed on the screen, so nothing reaches another program.
 */
import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import type { ElectronApplication } from '@playwright/test';

/** Posts window messages to one window: keys (WM_CHAR) and presses (WM_LBUTTONDOWN/UP). */
const POSTER = `
Add-Type -Namespace KeysProof -Name Win -MemberDefinition '[DllImport("user32.dll")] public static extern bool PostMessageW(System.IntPtr h, uint m, System.IntPtr w, System.IntPtr l);'
$h = [IntPtr]::new([Int64]$env:PROOF_HWND)
[Console]::Out.WriteLine('ready')
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $p = $line.Split(' ')
  if ($p[0] -eq 'char') {
    $code = [int][char]$p[1]
    for ($i = 0; $i -lt [int]$p[2]; $i++) {
      [void][KeysProof.Win]::PostMessageW($h, 0x0102, [IntPtr]$code, [IntPtr]1)
      Start-Sleep -Milliseconds ([int]$p[3])
    }
  } elseif ($p[0] -eq 'click') {
    $l = [IntPtr](([int]$p[2] -shl 16) -bor [int]$p[1])
    [void][KeysProof.Win]::PostMessageW($h, 0x0200, [IntPtr]0, $l)
    Start-Sleep -Milliseconds 40
    [void][KeysProof.Win]::PostMessageW($h, 0x0201, [IntPtr]1, $l)
    Start-Sleep -Milliseconds 80
    [void][KeysProof.Win]::PostMessageW($h, 0x0202, [IntPtr]0, $l)
  } else { break }
  [Console]::Out.WriteLine("done $($p[0])")
}
`;

/** The app's main window handle, as the poster names it. */
export function windowHandle(app: ElectronApplication): Promise<string> {
  return app.evaluate(({ BrowserWindow }) => {
    const handle = BrowserWindow.getAllWindows()[0]?.getNativeWindowHandle();
    return handle === undefined ? '0' : handle.readBigUInt64LE(0).toString();
  });
}

export class Poster {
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
      { env: { ...process.env, PROOF_HWND: hwnd }, windowsHide: true },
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

  /** Types `count` of one character, one every `everyMs`; resolves when the last is posted. */
  type(char: string, count: number, everyMs: number): Promise<string> {
    const done = this.#next();
    this.#child.stdin.write(`char ${char} ${count} ${everyMs}\n`);
    return done;
  }

  press(x: number, y: number): Promise<string> {
    const done = this.#next();
    this.#child.stdin.write(`click ${x} ${y}\n`);
    return done;
  }

  stop(): void {
    this.#child.stdin.write('quit\n');
    this.#child.stdin.end();
    if (this.#child.pid !== undefined && this.#child.exitCode === null) {
      setTimeout(() => this.#child.kill(), 2000).unref();
    }
  }
}
