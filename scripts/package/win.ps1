# Windows helpers for scripts/package-check.ts and scripts/finish-shots.ts. Every
# command that touches a window acts only on windows of ONE process id given by
# the caller (a process the script started itself); nothing here looks a window
# or a process up by its name. Three commands touch the screen itself, for
# pictures of what the system draws: grab, cursor and button.
#
#   win.ps1 windows <pid>                    top-level windows of the process, as JSON
#   win.ps1 post <hwnd> <msg> <wparam> <lparam>
#   win.ps1 menu <pid> <item name>           invokes a menu item shown by the process
#   win.ps1 elements <pid>                   UI Automation tree of the process's windows (names only)
#   win.ps1 folder <pid> <path>              answers the process's folder dialog with a path
#   win.ps1 rects <pid>                      the visible top-level windows of the process with their
#                                            place on the screen, in physical pixels, as JSON
#   win.ps1 grab <x> <y> <width> <height> <file.png>   a picture of that part of the screen
#   win.ps1 cursor [<x> <y>]                 where the pointer is, or puts it there (physical pixels)
#   win.ps1 button <down|up>                 holds or lets go of the primary mouse button
#   win.ps1 front                            the process id of the window in front
#   win.ps1 at <x> <y> [<x> <y> ...]         the process id of the window drawn at each point
param([Parameter(Position = 0)][string]$Command, [Parameter(Position = 1, ValueFromRemainingArguments = $true)][string[]]$Rest)
$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class PackageCheckWin {
  public delegate bool EnumProc(IntPtr hwnd, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr data);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder text, int size);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int size);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr wparam, IntPtr lparam);
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out Point point);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  public static uint Front() { uint pid; GetWindowThreadProcessId(GetForegroundWindow(), out pid); return pid; }
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
  public static uint At(int x, int y) { Point point; point.X = x; point.Y = y; uint pid; GetWindowThreadProcessId(WindowFromPoint(point), out pid); return pid; }
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);

  public static List<string[]> Windows(uint wanted) {
    var found = new List<string[]>();
    EnumWindows((hwnd, data) => {
      uint pid;
      GetWindowThreadProcessId(hwnd, out pid);
      if (pid != wanted) return true;
      var cls = new StringBuilder(256);
      var title = new StringBuilder(512);
      GetClassName(hwnd, cls, cls.Capacity);
      GetWindowText(hwnd, title, title.Capacity);
      found.Add(new[] { hwnd.ToInt64().ToString(), cls.ToString(), title.ToString(), IsWindowVisible(hwnd) ? "1" : "0" });
      return true;
    }, IntPtr.Zero);
    return found;
  }

  [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr dialog, int id);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr hwnd, uint msg, IntPtr wparam, string lparam);

  // The edit inside the folder box: directly, or inside its combo box.
  static IntPtr FindEdit(IntPtr box) {
    var cls = new StringBuilder(64);
    GetClassName(box, cls, cls.Capacity);
    if (cls.ToString() == "Edit") return box;
    IntPtr edit = FindWindowEx(box, IntPtr.Zero, "Edit", null);
    if (edit != IntPtr.Zero) return edit;
    IntPtr combo = FindWindowEx(box, IntPtr.Zero, "ComboBox", null);
    return combo == IntPtr.Zero ? IntPtr.Zero : FindWindowEx(combo, IntPtr.Zero, "Edit", null);
  }

  // Types a path into a folder dialog's folder box and presses its OK button (control 1).
  public static string AnswerFolder(IntPtr dialog, string path) {
    IntPtr box = GetDlgItem(dialog, 1152);
    if (box == IntPtr.Zero) return "no folder box";
    IntPtr edit = FindEdit(box);
    if (edit == IntPtr.Zero) return "no folder edit";
    SendMessage(edit, 0x000C /* WM_SETTEXT */, IntPtr.Zero, path);
    IntPtr ok = GetDlgItem(dialog, 1);
    if (ok == IntPtr.Zero) return "no ok button";
    PostMessage(dialog, 0x0111 /* WM_COMMAND */, (IntPtr)1 /* IDOK, BN_CLICKED */, ok);
    return "answered";
  }
}
'@

function Get-OwnWindows([uint32]$ProcessId) {
  [PackageCheckWin]::Windows($ProcessId) | ForEach-Object {
    [pscustomobject]@{ hwnd = [int64]$_[0]; class = $_[1]; title = $_[2]; visible = ($_[3] -eq '1') }
  }
}

function Get-OwnElements([int]$ProcessId) {
  Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
  $root = [System.Windows.Automation.AutomationElement]::RootElement
  $condition = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ProcessIdProperty, $ProcessId)
  $root.FindAll([System.Windows.Automation.TreeScope]::Children, $condition)
}

switch ($Command) {
  'windows' {
    $list = @(Get-OwnWindows ([uint32]$Rest[0]))
    ConvertTo-Json -InputObject $list -Compress
  }
  'post' {
    $ok = [PackageCheckWin]::PostMessage([IntPtr][int64]$Rest[0], [uint32]$Rest[1], [IntPtr][int64]$Rest[2], [IntPtr][int64]$Rest[3])
    if ($ok) { 'posted' } else { 'failed' }
  }
  'menu' {
    $processId = [int]$Rest[0]
    $name = $Rest[1]
    $deadline = (Get-Date).AddSeconds(5)
    while ((Get-Date) -lt $deadline) {
      foreach ($top in (Get-OwnElements $processId)) {
        $condition = New-Object System.Windows.Automation.PropertyCondition(
          [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
          [System.Windows.Automation.ControlType]::MenuItem)
        foreach ($item in $top.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)) {
          if ($item.Current.ProcessId -ne $processId) { continue }
          if ($item.Current.Name -ne $name) { continue }
          $pattern = $null
          if ($item.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
            $pattern.Invoke()
            'invoked'
            return
          }
        }
      }
      Start-Sleep -Milliseconds 200
    }
    'not found'
  }
  'elements' {
    $processId = [int]$Rest[0]
    foreach ($top in (Get-OwnElements $processId)) {
      $all = $top.FindAll([System.Windows.Automation.TreeScope]::Subtree, [System.Windows.Automation.Condition]::TrueCondition)
      foreach ($element in $all) {
        '{0} | {1} | {2}' -f $element.Current.ControlType.ProgrammaticName, $element.Current.Name, $element.Current.AutomationId
      }
    }
  }
  'folder' {
    $processId = [int]$Rest[0]
    $path = $Rest[1]
    $deadline = (Get-Date).AddSeconds(20)
    $last = 'no dialog'
    while ((Get-Date) -lt $deadline) {
      # The system dialog (class #32770) of this process only.
      foreach ($dialog in (Get-OwnWindows ([uint32]$processId) | Where-Object { $_.class -eq '#32770' -and $_.visible })) {
        Start-Sleep -Milliseconds 500
        $last = [PackageCheckWin]::AnswerFolder([IntPtr]$dialog.hwnd, $path)
        if ($last -ne 'answered') { continue }
        # A typed folder is first opened; pressing OK again selects the folder that is open.
        for ($press = 0; $press -lt 3; $press++) {
          Start-Sleep -Milliseconds 1500
          $open = Get-OwnWindows ([uint32]$processId) | Where-Object { $_.hwnd -eq $dialog.hwnd -and $_.visible }
          if ($null -eq $open) { 'answered'; return }
          [void][PackageCheckWin]::PostMessage([IntPtr]$dialog.hwnd, 0x0111, [IntPtr]1, [IntPtr]::Zero)
        }
        $last = 'dialog stayed open'
      }
      Start-Sleep -Milliseconds 300
    }
    $last
  }
  'rects' {
    [void][PackageCheckWin]::SetProcessDPIAware()
    $list = @(Get-OwnWindows ([uint32]$Rest[0]) | Where-Object { $_.visible } | ForEach-Object {
      $rect = New-Object PackageCheckWin+Rect
      [void][PackageCheckWin]::GetWindowRect([IntPtr]$_.hwnd, [ref]$rect)
      [pscustomobject]@{
        hwnd = $_.hwnd; class = $_.class; title = $_.title
        x = $rect.Left; y = $rect.Top; width = $rect.Right - $rect.Left; height = $rect.Bottom - $rect.Top
      }
    })
    ConvertTo-Json -InputObject $list -Compress
  }
  'grab' {
    [void][PackageCheckWin]::SetProcessDPIAware()
    Add-Type -AssemblyName System.Drawing
    $bitmap = New-Object System.Drawing.Bitmap ([int]$Rest[2]), ([int]$Rest[3])
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.CopyFromScreen([int]$Rest[0], [int]$Rest[1], 0, 0, $bitmap.Size)
    $bitmap.Save($Rest[4], [System.Drawing.Imaging.ImageFormat]::Png)
    $graphics.Dispose()
    $bitmap.Dispose()
    'saved'
  }
  'cursor' {
    [void][PackageCheckWin]::SetProcessDPIAware()
    if ($Rest.Count -ge 2) {
      [void][PackageCheckWin]::SetCursorPos([int]$Rest[0], [int]$Rest[1])
      # A move the system hears, so what is under the pointer learns it is there.
      [PackageCheckWin]::mouse_event(0x0001, 0, 0, 0, [UIntPtr]::Zero)
    }
    $point = New-Object PackageCheckWin+Point
    [void][PackageCheckWin]::GetCursorPos([ref]$point)
    '{0},{1}' -f $point.X, $point.Y
  }
  'button' {
    $flag = if ($Rest[0] -eq 'down') { 0x0002 } else { 0x0004 }
    [PackageCheckWin]::mouse_event([uint32]$flag, 0, 0, 0, [UIntPtr]::Zero)
    $Rest[0]
  }
  'front' {
    [PackageCheckWin]::Front()
  }
  'at' {
    [void][PackageCheckWin]::SetProcessDPIAware()
    $found = @()
    for ($i = 0; $i + 1 -lt $Rest.Count; $i += 2) { $found += [PackageCheckWin]::At([int]$Rest[$i], [int]$Rest[$i + 1]) }
    $found -join ','
  }
  default { throw "unknown command: $Command" }
}
