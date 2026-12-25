import fs from 'node:fs'
import path from 'node:path'
import { exec, guard } from './base'

// Only the helper runs hidden. Explorer itself must be visible. Pass paths as data,
// not as shell commands or /select arguments (commas and spaces are legal names).
const windowsExplorer = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$folder = $env:SHOTWEAVE_OPEN_DIRECTORY
$file = $env:SHOTWEAVE_SELECT_FILE
$sh = New-Object -ComObject Shell.Application
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ExplorerWindow {
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hwnd, int command);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
}
'@
function Find-ShotWeaveWindow {
    foreach ($window in @($sh.Windows())) {
        try {
            if ($window.Document.Folder.Self.Path -eq $folder) { return $window }
        } catch { continue }
    }
}
$view = Find-ShotWeaveWindow
if (!$view) { $sh.Open($folder) }
for ($attempt=0; $attempt -lt 55; $attempt++) {
    if (!$view) { $view = Find-ShotWeaveWindow }
    if ($view) {
        try {
            $hwnd = [IntPtr]([long]$view.HWND)
            if ([ExplorerWindow]::IsIconic($hwnd)) {
                [void][ExplorerWindow]::ShowWindowAsync($hwnd, 9)
            } elseif (![ExplorerWindow]::IsWindowVisible($hwnd)) {
                [void][ExplorerWindow]::ShowWindowAsync($hwnd, 5)
            } else {
                if ($view.Document.Folder.Self.Path -ne $folder) { exit 3 }
                $ready = !$file
                if ($file) {
                    $item = $view.Document.Folder.ParseName([IO.Path]::GetFileName($file))
                    if ($item -and $item.Path -eq $file) {
                        # Select, deselect others, scroll into view and focus.
                        $view.Document.SelectItem($item, 29)
                        foreach ($selected in @($view.Document.SelectedItems())) {
                            if ($selected.Path -eq $file) { $ready = $true; break }
                        }
                    }
                }
                if ($ready) {
                    [void][ExplorerWindow]::SetForegroundWindow($hwnd)
                    [Console]::Write('shown')
                    exit 0
                }
            }
        } catch { $view = $null }
    }
    Start-Sleep -Milliseconds 90
}
exit 2
`
const pending = new Map<string, Promise<void>>()
export async function showInExplorer(target: string, select = false) {
  guard(process.platform === 'win32', '此操作需要 Windows 资源管理器')
  guard(path.isAbsolute(target), '目录必须为绝对路径')
  const resolved = path.resolve(target)
  const folder = select ? path.dirname(resolved) : resolved
  const stat = fs.statSync(resolved, { throwIfNoEntry: false })
  guard(
    select ? stat?.isFile() : stat?.isDirectory(),
    select ? '成片文件不存在，请刷新作品库' : '目录不存在，请检查工作目录',
  )
  const key = (select ? 'file:' : 'dir:') + resolved
  const inFlight = pending.get(key)
  if (inFlight) return inFlight
  const job = exec(
    path.join(
      process.env.SystemRoot || 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    ),
    [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-STA',
      '-EncodedCommand',
      Buffer.from(windowsExplorer, 'utf16le').toString('base64'),
    ],
    {
      windowsHide: true,
      timeout: 10000,
      env: {
        ...process.env,
        SHOTWEAVE_OPEN_DIRECTORY: folder,
        SHOTWEAVE_SELECT_FILE: select ? resolved : '',
      },
    },
  )
    .then(({ stdout }) => guard(stdout.trim() === 'shown', '无法确认资源管理器状态'))
    .catch(() => {
      throw Error(
        (select ? '无法在资源管理器中选中成片' : '无法显示资源管理器窗口') + '，请检查本机目录 ' + folder,
      )
    })
    .finally(() => pending.delete(key))
  pending.set(key, job)
  return job
}
