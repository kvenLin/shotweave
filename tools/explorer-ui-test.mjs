// Manual Windows integration check. Only inspect and close windows for the unique fixture folders.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright-core'

assert.equal(process.platform, 'win32')
const home = fs.mkdtempSync(path.resolve('.test-explorer-'))
const project = randomUUID(),
  dir = path.join(home, 'projects', project),
  id = randomUUID()
const exportsDir = path.join(home, '导出 目录, 01 & 测试')
const folder = path.join(home, '片段 [A] & 纪念, 01')
const name = '成片 (A), 试映 & 100%-import-' + id.slice(0, 8) + '.mp4'
const media = path.join(folder, name),
  inbox = path.join(dir, 'inbox')
const write = (file, v) => fs.writeFileSync(file, JSON.stringify(v))
const script = String.raw`
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$sh=New-Object -ComObject Shell.Application
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class WindowTest {
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
 [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr h, int command);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
}
'@
$visible=$false
$selected=$false
$front=$false
$found=$false
for($n=0;$n -lt 22;$n++){
 foreach($w in @($sh.Windows())){
  try{
   if($w.Document.Folder.Self.Path -ne $env:VERIFY_DIR){continue}
   $found=$true
   $handle=[IntPtr]([long]$w.HWND)
   $minimized=[WindowTest]::IsIconic($handle)
   $visible=[WindowTest]::IsWindowVisible($handle) -and !$minimized
   $front=[WindowTest]::GetForegroundWindow() -eq $handle
   if($env:VERIFY_FILE){
    foreach($entry in @($w.Document.SelectedItems())){if($entry.Path -eq $env:VERIFY_FILE){$selected=$true}}
   }else{$selected=$true}
   if($env:VERIFY_ACTION -eq 'close'){$w.Quit()}
   if($env:VERIFY_ACTION -eq 'clear'){
     $w.Document.SelectItem($w.Document.Folder.ParseName([IO.Path]::GetFileName($env:VERIFY_FILE)),0)
     [void][WindowTest]::ShowWindowAsync($handle,6)
     Start-Sleep -Milliseconds 250
     $minimized=[WindowTest]::IsIconic($handle)
   }
  } catch {}
 }
 if(($visible -and $selected) -or $env:VERIFY_ACTION){break}
 Start-Sleep -Milliseconds 100
}
@{found=$found;visible=$visible;selected=$selected;front=$front;min=$minimized;handle=[long]$handle}|ConvertTo-Json -Compress
`
function see(dir, file = '', action = '') {
  assert(path.dirname(dir) === home || dir === inbox)
  return JSON.parse(
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-STA',
        '-EncodedCommand',
        Buffer.from(script, 'utf16le').toString('base64'),
      ],
      {
        env: { ...process.env, VERIFY_DIR: dir, VERIFY_FILE: file, VERIFY_ACTION: action },
        encoding: 'utf8',
        windowsHide: true,
        timeout: 13000,
      },
    ),
  )
}
let service, browser
try {
  for (const d of [dir, exportsDir, folder]) fs.mkdirSync(d, { recursive: true })
  execFileSync(
    'ffmpeg',
    ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=320x180:d=1', '-c:v', 'libx264', media],
    { windowsHide: true },
  )
  write(path.join(home, 'config.json'), { exports: exportsDir, paused: true })
  const savedPath = process.env.SHOTWEAVE_TEST_ALT_SEPARATOR ? media.replaceAll('\\', '/') : media
  write(path.join(dir, 'project.json'), {
    id: project,
    title: '临时检验',
    rev: 1,
    updated: new Date().toISOString(),
    shots: [],
    assets: [],
    script: '',
    scriptReview: 'pending',
    scriptNote: '',
    music: '',
    musicGain: 0,
    look: '',
    ratio: '16:9',
    rights: [],
    exports: [{ id, name, path: savedPath, duration: 1, when: new Date().toISOString() }],
  })
  write(path.join(home, 'active.json'), project)
  const bundle = path.resolve(process.argv[2] || 'dist')
  service = spawn(process.execPath, [path.join(bundle, 'main.cjs'), 'serve'], {
    env: {
      ...process.env,
      SHOTWEAVE_HOME: home,
      SHOTWEAVE_PORT: String(34000 + Math.floor(Math.random() * 9000)),
    },
    cwd: home,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  const ticket = path.join(home, 'bridge.json')
  for (let i = 0; i < 100 && !fs.existsSync(ticket); i++) await delay(100)
  const { url, pid } = JSON.parse(fs.readFileSync(ticket, 'utf8'))
  assert.equal(pid, service.pid)
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage()
  page.setDefaultTimeout(12000)
  await page.goto(url + '/?page=films')
  async function click(label, dir, file) {
    const result = page.waitForResponse(
      (r) => r.url() === url + '/api' && ['open_folder', 'reveal'].includes(r.request().postDataJSON().name),
    )
    await page.getByRole('button', { name: label, exact: true }).first().click()
    const res = await result
    const observed = see(dir, file)
    console.log(label, res.status(), observed)
    if (!res.ok()) console.log((await res.text()).slice(0, 120))
    return res.ok() && observed.visible && observed.selected
  }
  const opened = await click('导出目录', exportsDir)
  const located = await click('定位文件', folder, media)
  if (located) assert(see(folder, media, 'clear').min, 'Test window did not minimize')
  const again = await click('定位文件', folder, media)
  await page.locator('.switcher').click()
  await page.getByRole('button', { name: '工作目录', exact: true }).click()
  const settings = await click('打开导出目录', exportsDir)
  const received = await click('打开本项目 AI 素材收件箱', inbox)
  assert(
    opened && located && again && settings && received,
    'Windows Explorer did not display the expected targets',
  )
} finally {
  await browser?.close()
  if (service && service.exitCode === null) service.kill()
  for (const d of [folder, exportsDir, inbox]) see(d, '', 'close')
  if (path.dirname(home) === process.cwd() && path.basename(home).startsWith('.test-explorer-'))
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 })
}
