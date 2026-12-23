/**
 * What `pnpm package:check --update` needs to follow a whole update of the
 * installable app without the real installer: a newer copy of the same build,
 * and a program that takes the installer's place.
 *
 * The real installer writes to the person's own app folder, Start menu and
 * registry, so no check runs it. The stand-in is started by the app exactly
 * as the installer is (same arguments, detached, after the host stopped) and
 * does the part that matters to the app: it waits until nothing holds the
 * app's files, puts the newer copy in their place and starts it.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The version the newer copy says it is. */
export const NEWER = '99.0.0';

/** The same `out/`, packed again as a newer version, unpacked. Answers its folder. */
export function packNewer(root: string, output: string): string {
  const cli = join(root, 'node_modules', 'electron-builder', 'cli.js');
  const result = spawnSync(
    process.execPath,
    [
      cli,
      '--win',
      'dir',
      '--x64',
      '--publish',
      'never',
      `-c.directories.output=${output}`,
      `-c.extraMetadata.version=${NEWER}`,
    ],
    { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 },
  );
  const folder = join(output, 'win-unpacked');
  if (result.status !== 0 || !existsSync(folder)) {
    throw new Error(
      `packing the newer copy: ${(result.stderr || result.stdout || '').slice(-600)}`,
    );
  }
  return folder;
}

const SOURCE = String.raw`
using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
public static class StandIn {
  static string Var(string name) { return Environment.GetEnvironmentVariable(name) ?? ""; }
  static void Copy(string from, string to) {
    Directory.CreateDirectory(to);
    foreach (string file in Directory.GetFiles(from)) File.Copy(file, Path.Combine(to, Path.GetFileName(file)), true);
    foreach (string dir in Directory.GetDirectories(from)) Copy(dir, Path.Combine(to, Path.GetFileName(dir)));
  }
  public static int Main(string[] args) {
    string log = Var("STANDIN_LOG");
    File.AppendAllText(log, "args " + string.Join(" ", args) + "\n");
    string to = Var("STANDIN_TO");
    string away = to + "-before";
    for (int tries = 0; ; tries++) {
      try { Directory.Move(to, away); break; }
      catch (Exception error) {
        if (tries >= 240) { File.AppendAllText(log, "held " + error.Message + "\n"); return 1; }
        Thread.Sleep(250);
      }
    }
    File.AppendAllText(log, "free\n");
    Copy(Var("STANDIN_FROM"), to);
    var start = new ProcessStartInfo(Path.Combine(to, Var("STANDIN_EXE")), "--updated " + Var("STANDIN_ARGS"));
    start.UseShellExecute = false;
    Process app = Process.Start(start);
    File.AppendAllText(log, "started " + app.Id + "\n");
    return 0;
  }
}
`;

/** Compiles the stand-in with the compiler Windows carries. Answers its bytes. */
export function standInInstaller(folder: string): Buffer {
  mkdirSync(folder, { recursive: true });
  const source = join(folder, 'stand-in.cs');
  const made = join(folder, 'stand-in.exe');
  writeFileSync(source, SOURCE);
  const compiler = join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'Microsoft.NET',
    'Framework64',
    'v4.0.30319',
    'csc.exe',
  );
  const result = spawnSync(compiler, ['/nologo', '/target:winexe', `/out:${made}`, source], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (result.status !== 0) throw new Error(`the stand-in: ${result.stdout || result.error}`);
  return readFileSync(made);
}
