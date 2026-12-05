// biome-ignore-all lint/suspicious/noTemplateCurlyInString: the shell scripts below use ${…} themselves
import { win32 } from 'node:path';
import { SHELL_MARK_OSC } from '../../shared/terminal';
import { envValue, type ShellSpec } from './shells';

/**
 * Shell integration without touching the person's profile files: each shell
 * gets a session-only prompt hook that reports the working folder and marks
 * the prompt, the start of a command and its end with the exit code, as
 * private OSC sequences (`ESC ] 6973 ; <kind>[;payload] BEL`). Payloads are
 * percent-encoded for control characters and `%`, except `cwdraw`, which
 * Command Prompt sends as is.
 */

const MARK = String(SHELL_MARK_OSC);

/** PowerShell 5.1 and 7. Passed with -EncodedCommand, so no file and no execution policy is involved. */
export const POWERSHELL_HOOK = [
  `if ($global:__complotHooked -or $Host.Name -ne 'ConsoleHost') { return }`,
  `$global:__complotHooked = $true`,
  `$global:__complotLastId = -1`,
  `$__complotFirst = Get-History -Count 1`,
  `if ($null -ne $__complotFirst) { $global:__complotLastId = $__complotFirst.Id }`,
  `Remove-Variable __complotFirst`,
  `function global:__complotEscape([string]$s) {`,
  `  $b = New-Object System.Text.StringBuilder`,
  `  foreach ($c in $s.ToCharArray()) {`,
  `    $n = [int]$c`,
  `    if ($n -lt 32 -or $n -eq 127 -or $n -eq 37) { [void]$b.Append('%' + $n.ToString('X2')) } else { [void]$b.Append($c) }`,
  `  }`,
  `  $b.ToString()`,
  `}`,
  `function global:__complotMark([string]$kind) { [string][char]27 + ']${MARK};' + $kind + [char]7 }`,
  `$global:__complotPrompt = $function:prompt`,
  `function global:prompt {`,
  `  $ok = $?`,
  `  $code = $global:LASTEXITCODE`,
  `  $out = ''`,
  `  $loc = $executionContext.SessionState.Path.CurrentLocation`,
  `  if ($loc.Provider.Name -eq 'FileSystem') { $out += __complotMark ('cwd;' + (__complotEscape $loc.ProviderPath)) }`,
  `  $last = Get-History -Count 1`,
  `  if ($null -ne $last -and $last.Id -ne $global:__complotLastId) {`,
  `    $global:__complotLastId = $last.Id`,
  `    if ($ok) { $exit = 0 } elseif ($code -is [int] -and $code -ne 0) { $exit = $code } else { $exit = 1 }`,
  `    $out += __complotMark ('done;' + $exit)`,
  `  } else { $out += __complotMark 'done;' }`,
  `  $out += __complotMark 'prompt'`,
  `  if ($null -ne $global:__complotPrompt) { $text = & $global:__complotPrompt } else { $text = 'PS ' + $loc + '> ' }`,
  `  $global:LASTEXITCODE = $code`,
  `  $out + $text + (__complotMark 'input')`,
  `}`,
  `if ($null -eq (Get-Command PSConsoleHostReadLine -CommandType Function -ErrorAction SilentlyContinue)) { Import-Module PSReadLine -ErrorAction SilentlyContinue }`,
  `$__complotFound = Get-Command PSConsoleHostReadLine -CommandType Function -ErrorAction SilentlyContinue`,
  `if ($null -ne $__complotFound -and $__complotFound.ModuleName -ne '') {`,
  `  $global:__complotOriginalReadLine = $__complotFound.ModuleName + '\\PSConsoleHostReadLine'`,
  `  function global:PSConsoleHostReadLine {`,
  `    $line = & $global:__complotOriginalReadLine`,
  `    if (-not [string]::IsNullOrWhiteSpace($line)) { [Console]::Write((__complotMark ('exec;' + (__complotEscape $line)))) }`,
  `    $line`,
  `  }`,
  `}`,
  `Remove-Variable __complotFound`,
].join('\n');

/** bash (Git Bash). Loaded with --init-file; the person's own startup files are sourced first. */
export const BASH_HOOK = [
  '# Complot: session-only prompt hook. Your own startup files are sourced first.',
  'if [ -n "$__COMPLOT_LOGIN" ]; then',
  '  unset __COMPLOT_LOGIN',
  '  [ -r /etc/profile ] && . /etc/profile',
  '  if [ -r "$HOME/.bash_profile" ]; then . "$HOME/.bash_profile"',
  '  elif [ -r "$HOME/.bash_login" ]; then . "$HOME/.bash_login"',
  '  elif [ -r "$HOME/.profile" ]; then . "$HOME/.profile"',
  '  fi',
  'else',
  '  [ -r "$HOME/.bashrc" ] && . "$HOME/.bashrc"',
  'fi',
  'if [ -z "$__complot_hooked" ]; then',
  '__complot_hooked=1',
  '__complot_armed=0',
  '__complot_running=0',
  '__complot_esc() {',
  '  local s="$1"',
  '  s="${s//\\%/%25}"',
  '  s="${s//$\'\\n\'/%0A}"',
  '  s="${s//$\'\\r\'/%0D}"',
  '  s="${s//$\'\\t\'/%09}"',
  '  s="${s//$\'\\e\'/%1B}"',
  '  s="${s//$\'\\a\'/%07}"',
  '  __complot_out="$s"',
  '}',
  `__complot_mark() { printf '\\033]${MARK};%s\\007' "$1"; }`,
  '__complot_precmd() {',
  '  local code=$?',
  '  __complot_armed=0',
  '  __complot_esc "$PWD"',
  '  __complot_mark "cwd;$__complot_out"',
  '  if [ "$__complot_running" = 1 ]; then __complot_mark "done;$code"; else __complot_mark "done;"; fi',
  '  __complot_running=0',
  '  __complot_mark "prompt"',
  '}',
  '__complot_arm() { __complot_armed=1; }',
  '__complot_preexec() {',
  '  [ "$__complot_armed" = 1 ] || return 0',
  '  __complot_armed=0',
  '  __complot_running=1',
  '  __complot_esc "$BASH_COMMAND"',
  '  __complot_mark "exec;$__complot_out"',
  '}',
  '__complot_pc="${PROMPT_COMMAND%;}"',
  'PROMPT_COMMAND="__complot_precmd${__complot_pc:+;$__complot_pc};__complot_arm"',
  'unset __complot_pc',
  `PS1="\${PS1}\\[\\033]${MARK};input\\007\\]"`,
  'if [ -z "$(trap -p DEBUG)" ]; then trap \'__complot_preexec\' DEBUG; fi',
  'fi',
  '',
].join('\n');

/** Command Prompt cannot run a hook; its PROMPT variable can still carry the marks. */
export function cmdPrompt(userPrompt: string | undefined): string {
  const mark = (kind: string): string => `$E]${MARK};${kind}$E\\`;
  const base = userPrompt === undefined || userPrompt === '' ? '$P$G' : userPrompt;
  return `${mark('cwdraw;$P')}${mark('done;')}${mark('prompt')}${base}${mark('input')}`;
}

/** Splits a command line into arguments: spaces separate, double quotes group. */
export function splitArgs(text: string): string[] {
  const args: string[] = [];
  let current = '';
  let quoted = false;
  let started = false;
  for (const char of text) {
    if (char === '"') {
      quoted = !quoted;
      started = true;
    } else if (!quoted && (char === ' ' || char === '\t' || char === '\n' || char === '\r')) {
      if (started) args.push(current);
      current = '';
      started = false;
    } else {
      current += char;
      started = true;
    }
  }
  if (started) args.push(current);
  return args;
}

/** Variables of the app's own processes that must not leak into a person's shell. */
function isInternalVariable(name: string): boolean {
  const upper = name.toUpperCase();
  return (
    upper.startsWith('ELECTRON_') ||
    upper.startsWith('COMPLOT_') ||
    upper === 'CHROME_CRASHPAD_PIPE_NAME' ||
    upper === 'NODE_CHANNEL_FD' ||
    upper === 'NODE_UNIQUE_ID'
  );
}

/** The environment of a child process: the host's own, without internal variables. */
export function cleanEnv(
  source: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) {
    if (value !== undefined && !isInternalVariable(name)) env[name] = value;
  }
  return env;
}

/** Sets a variable, replacing any existing spelling of the same name (Windows names ignore case). */
export function setVariable(env: Record<string, string>, name: string, value: string): void {
  const lower = name.toLowerCase();
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === lower && key !== name) delete env[key];
  }
  env[name] = value;
}

/** Applies `NAME=value` lines (the `terminal.env` setting). `%NAME%` expands to the current value. */
export function applyEnvLines(env: Record<string, string>, lines: string): void {
  for (const raw of lines.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const equals = line.indexOf('=');
    if (equals <= 0) continue;
    const name = line.slice(0, equals).trim();
    if (!/^[A-Za-z_][\w().-]*$/.test(name) || isInternalVariable(name)) continue;
    const value = line
      .slice(equals + 1)
      .trimStart()
      .replace(/%([A-Za-z_][\w().-]*)%/g, (whole, ref: string) => envValue(env, ref) ?? whole);
    setVariable(env, name, value);
  }
}

export interface Launch {
  readonly file: string;
  readonly args: string[];
  readonly env: Record<string, string>;
  /** Whether the injected hook is expected to report marks. */
  readonly integration: boolean;
}

const POWERSHELL_COMMAND_FLAGS = new Set([
  '-c',
  '-command',
  '-f',
  '-file',
  '-e',
  '-ec',
  '-encodedcommand',
  '-noexit',
]);

export interface LaunchOptions {
  readonly extraArgs: readonly string[];
  readonly env: Record<string, string>;
  /** Absolute Windows path of the bash hook file. */
  readonly bashHookFile: string;
}

export function buildLaunch(shell: ShellSpec, options: LaunchOptions): Launch {
  const env = { ...options.env };
  setVariable(env, 'COLORTERM', 'truecolor');
  setVariable(env, 'TERM_PROGRAM', 'Complot');
  const extra = [...options.extraArgs];
  switch (shell.kind) {
    case 'pwsh':
    case 'powershell': {
      const takesCommand = extra.some((arg) => POWERSHELL_COMMAND_FLAGS.has(arg.toLowerCase()));
      if (takesCommand) return { file: shell.path, args: extra, env, integration: false };
      const encoded = Buffer.from(POWERSHELL_HOOK, 'utf16le').toString('base64');
      return {
        file: shell.path,
        args: ['-NoLogo', ...extra, '-NoExit', '-EncodedCommand', encoded],
        env,
        integration: true,
      };
    }
    case 'cmd':
      setVariable(env, 'PROMPT', cmdPrompt(envValue(env, 'PROMPT')));
      return { file: shell.path, args: extra, env, integration: true };
    case 'gitbash': {
      setVariable(env, 'CHERE_INVOKING', '1');
      setVariable(env, '__COMPLOT_LOGIN', '1');
      setVariable(env, 'TERM', 'xterm-256color');
      const hook = options.bashHookFile.replace(/\\/g, '/');
      return {
        file: shell.path,
        args: ['--init-file', hook, '-i', ...extra],
        env,
        integration: true,
      };
    }
    case 'wsl': {
      setVariable(env, 'TERM', 'xterm-256color');
      return {
        file: shell.path,
        args: ['-d', shell.distro ?? shell.label, ...extra],
        env,
        integration: false,
      };
    }
  }
}

/** Maps a Git Bash (MSYS) path to a Windows path: `/c/x` → `C:\x`, `/usr` → `<git>\usr`. */
export function msysToWindows(path: string, gitRoot: string | undefined, tempDir?: string): string {
  // Git Bash mounts the person's temp folder at /tmp.
  const temp = /^\/tmp(?:\/(.*))?$/.exec(path);
  if (temp !== null && tempDir !== undefined) {
    return win32.join(tempDir, (temp[1] ?? '').replace(/\//g, '\\'));
  }
  const drive = /^\/([a-zA-Z])(?:\/(.*))?$/.exec(path);
  if (drive !== null) {
    const letter = (drive[1] ?? 'c').toUpperCase();
    return win32.join(`${letter}:\\`, (drive[2] ?? '').replace(/\//g, '\\'));
  }
  if (path.startsWith('//')) return path.replace(/\//g, '\\');
  if (path.startsWith('/') && gitRoot !== undefined) {
    return win32.join(gitRoot, path.slice(1).replace(/\//g, '\\'));
  }
  return path;
}
