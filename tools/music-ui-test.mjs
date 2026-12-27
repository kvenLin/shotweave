import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import os from 'node:os'
import { once } from 'node:events'
import { spawn, execFileSync } from 'node:child_process'

// All browser actions use a new profile and disposable, paused workbench.
// Only non-musical test pulses and color bars are imported.
const executablePath = [
  process.env.SHOTWEAVE_BROWSER,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find((f) => f && fs.existsSync(f))
assert(executablePath, 'Please specify SHOTWEAVE_BROWSER')
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shotweave-mv-browser-'))
const output = process.env.SHOTWEAVE_UI_EVIDENCE
const file = (name) => path.join(home, name)
const ff = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', ...args], { windowsHide: true })
const error = []
let child, browser, app, page
async function capture(name) {
  if (output)
    await page.screenshot({ path: path.join(output, 'music-' + name + '.png'), animations: 'disabled' })
}
try {
  fs.writeFileSync(file('config.json'), JSON.stringify({ paused: true }))
  ff(
    '-f',
    'lavfi',
    '-i',
    'aevalsrc=if(lt(mod(t\\,0.5)\\,0.04)\\,0.15*sin(2*PI*700*t)\\,0):s=48000:d=8',
    file('beat.wav'),
  )
  ff('-f', 'lavfi', '-i', 'sine=frequency=233:duration=2', file('layer.flac'))
  ff(
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=160x90:rate=24:duration=5',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=901:duration=5',
    '-c:v',
    'libx264',
    '-c:a',
    'aac',
    file('clip.mp4'),
  )
  child = spawn(process.execPath, ['dist/main.cjs', 'serve'], {
    windowsHide: true,
    env: {
      ...process.env,
      SHOTWEAVE_HOME: home,
      SHOTWEAVE_PORT: String(31000 + Math.floor(Math.random() * 20000)),
    },
  })
  child.stderr.on('data', (d) => process.stderr.write(d))
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(() => {
      throw Error('startup failed')
    }),
  ])
  app = JSON.parse(fs.readFileSync(file('bridge.json'), 'utf8')).url
  const state = async () => (await fetch(app + '/state')).json()
  const ui = async (name, args) => {
    const res = await fetch(app + '/api', {
      method: 'POST',
      headers: { origin: app, 'X-ShotWeave': '1' },
      body: JSON.stringify({ name, args }),
    })
    const result = await res.json()
    assert(res.ok, result.error)
    return result
  }
  browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--disable-gpu', '--disable-background-networking', '--mute-audio'],
  })
  page = await browser.newPage({ viewport: { width: 1440, height: 920 } })
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => error.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('favicon')) error.push(m.text())
  })
  let connected = false,
    checks = 0
  await page.route('**/*', async (route) => {
    const req = route.request()
    if (!req.url().startsWith(app + '/')) return route.abort()
    if (req.url() === app + '/api' && req.method() === 'POST') {
      const { name, args } = req.postDataJSON()
      if (name === 'inspect_music' && args.checkSound) {
        assert.deepEqual(Object.keys(args).sort(), ['checkSound', 'project'])
        checks++
        return route.fulfill({
          json: { sound: { ready: connected, detail: connected ? '模拟连接已就绪' : '模拟连接不可用' } },
        })
      }
    }
    return route.continue()
  })
  await page.goto(app)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const fill = (name, value) => page.getByLabel(name, { exact: true }).fill(value)
  await button('新建项目').click()
  await page.getByPlaceholder('给故事取个名字').fill('本地节拍实验')
  await page.getByLabel(/空白 MV 项目/).check()
  await page.locator('.ratios button').filter({ hasText: '16:9' }).click()
  await button('创建项目').click()
  await page.locator('.mv').waitFor()
  const project = (await state()).project.id
  assert.equal((await state()).project.shots.length, 0)
  await page.locator('.mv-aside').getByText('检查中…', { exact: true }).waitFor({ state: 'hidden' })
  await capture('empty')
  await page.getByPlaceholder(/晨光 · 木琴版/).fill('本地试听')
  await page.getByPlaceholder(/清晨的水面/).fill('Original test pulse, no vocals')
  await fill('目标秒数', '8')
  const route = page.locator('.mv-route')
  assert.equal(await button('自动选择').getAttribute('aria-pressed'), 'true')
  assert.match(await route.innerText(), /ChatGPT Sound/)
  await button('用 Sound 生成').click()
  await page.getByText('模拟连接不可用').waitFor()
  assert.equal(checks, 1)
  assert.equal((await state()).jobs.length, 0)
  connected = true
  await button('检测 Sound').click()
  await page.getByText('模拟连接已就绪').waitFor()
  assert.equal(checks, 2)
  assert.match(await route.innerText(), /ChatGPT Sound/)
  await button('演唱').click()
  assert.match(await route.innerText(), /ACE Music Flash/)
  await page.getByPlaceholder(/在这里写下主歌/).fill('Not part of the cloud request')
  await button('ChatGPT Sound').click()
  assert(await button('用 Sound 生成').isDisabled())
  await button('自动选择').click()
  await button('环境声').click()
  assert.match(await route.innerText(), /Sound/)
  await button('音效').click()
  assert.equal(await button('音效').getAttribute('aria-pressed'), 'true')
  await fill('目标秒数', '1.2')
  await capture('sound')
  assert.equal((await state()).config.paused, true)
  await button('用 Sound 生成').click()
  await page.locator('.mv-job').waitFor()
  const [sound] = (await state()).jobs
  assert.equal(sound.action, 'sound')
  assert.equal(sound.sound.kind, 'effect')
  assert.equal(sound.state, 'queued')
  assert(!JSON.stringify(sound).includes('Not part of the cloud request'))
  await ui('cancel_job', { job: sound.id })
  await page.locator('.mv-job').filter({ hasText: '已取消' }).waitFor()
  await button('纯音乐').click()
  await fill('目标秒数', '181')
  assert.match(await route.innerText(), /ACE Music Flash/)
  await fill('目标秒数', '8')
  await page.setViewportSize({ width: 960, height: 720 })
  await capture('compose-compact')
  assert(await page.locator('.mv-compose').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await page.setViewportSize({ width: 1440, height: 920 })
  console.log('Automatic selection, pinned provider, cloud audio and local queue isolation verified')
  await button('本机 ACE').click()
  const status = await page.locator('.mv-aside small').first().innerText()
  console.log('native availability', status)
  if (/本机可用|本机已就绪/.test(status)) assert(await button('加入生成队列').isEnabled())
  if (await button('加入生成队列').isEnabled()) {
    await button('加入生成队列').click()
    await page.waitForFunction(async () =>
      (await (await fetch('/state')).json()).jobs.some((j) => j.action === 'music' && j.state === 'queued'),
    )
    const [job] = (await state()).jobs
    assert.equal(job.action, 'music')
    assert.equal(job.state, 'queued')
    await ui('cancel_job', { job: job.id })
    assert.equal((await state()).jobs[0].state, 'cancelled')
    console.log('paused native job queued and cancelled without inference')
  }
  const upload = async (name) => {
    const picked = page.waitForEvent('filechooser')
    await button('导入音乐').click()
    await (await picked).setFiles(file(name))
    await page.locator('.mv-player h2').filter({ hasText: name }).waitFor()
  }
  await upload('beat.wav')
  await button('设为主音乐').click()
  await page.locator('#mv-lyrics').waitFor()
  await button('审核通过').click()
  await button('撤销通过').waitFor()
  await button('估算节拍').click()
  await button('采用估算').click()
  assert.equal(Number(await page.getByLabel('速度 BPM').inputValue()), 120)
  await fill('第一拍（秒）', '0')
  const words = '[00:00.00]沿河\n[00:04.00]归航'
  fs.writeFileSync(file('original.lrc'), words)
  const chooseLyrics = page.waitForEvent('filechooser')
  await button('导入 LRC / TXT').click()
  await (await chooseLyrics).setFiles(file('original.lrc'))
  await page.waitForFunction((words) => document.querySelector('#mv-lyrics').value === words, words)
  const download = page.waitForEvent('download')
  await button('导出 LRC').click()
  const lyricsFile = await download
  assert.equal(lyricsFile.suggestedFilename(), 'beat.lrc')
  await lyricsFile.saveAs(file('export.lrc'))
  assert.equal(fs.readFileSync(file('export.lrc'), 'utf8'), '[00:00.000]沿河\n[00:04.000]归航\n')
  await page.locator('.bar nav').getByText('分镜', { exact: true }).click()
  await page.locator('.bar nav').getByText('音乐 MV', { exact: true }).click()
  assert.equal(await page.locator('#mv-lyrics').inputValue(), words)
  await button('下一行歌词').click()
  await page.locator('.mv-current strong').filter({ hasText: '归航' }).waitFor()
  await button('上一行歌词').click()
  await page.locator('.mv-current strong').filter({ hasText: '沿河' }).waitFor()
  await page.locator('.mv-wave').click({ position: { x: 1, y: 45 } })
  await page.getByRole('button', { name: /在 .* 分段/ }).click()
  await fill('第 1 段起点', '0')
  await fill('第 1 段名称', '序章')
  await fill('第 1 段画面', 'A red lantern floats on a winding river.')
  await button('保存时间轴').click()
  await button('已保存').waitFor()
  await upload('layer.flac')
  await button('审核通过').click()
  await button('撤销通过').waitFor()
  await button('返回主音乐').click()
  await page.getByLabel('添加独立音轨').selectOption({ label: 'layer.flac' })
  await page.getByLabel('拖动音轨 1 入点').press('End')
  assert.equal(Number(await page.getByLabel('音轨 1 入点', { exact: true }).inputValue()), 7.99)
  await fill('音轨 1 入点', '1.5')
  await button('保存时间轴').click()
  await button('已保存').waitFor()
  await page.goto(app + '/?page=music')
  await page.locator('.mv-wave').waitFor()
  await page.waitForFunction(() => {
    const el = document.querySelector('.mv-wave canvas')
    return el
      .getContext('2d')
      .getImageData(0, 0, el.width, el.height)
      .data.some((n) => n > 0)
  })
  await page.locator('.mv-player audio[controls]').evaluate((a) => a.play())
  await page.waitForFunction(() => document.querySelector('.mv-player audio[controls]').currentTime > 1.8)
  assert(
    await page.locator('.mv-player audio:not([controls])').evaluate((a) => !a.paused && a.currentTime > 0),
  )
  await page.locator('.mv-player audio[controls]').evaluate((a) => {
    a.muted = true
    a.playbackRate = 1.25
  })
  await page.waitForFunction(() => {
    const a = document.querySelector('.mv-player audio:not([controls])')
    return a.muted && a.playbackRate === 1.25
  })
  await page.locator('.mv-player audio[controls]').evaluate((a) => {
    a.muted = false
    a.playbackRate = 1
    a.pause()
  })
  await capture('timeline')
  for (const width of [1440, 1280, 1024, 940]) {
    await page.setViewportSize({ width, height: 790 })
    const overflow = await page.evaluate(() =>
      [...document.querySelectorAll('.bar,.mv,.mv-body,.mv-rail,.flow-detail .scroll')].map((el) => [
        el.className,
        el.scrollWidth - el.clientWidth,
      ]),
    )
    console.log('layout', width, overflow)
    if (width === 1024) await capture('compact')
    assert(overflow.every(([, n]) => n <= 2))
  }
  await page.setViewportSize({ width: 1440, height: 920 })
  await button('追加 2 镜').click()
  await page.getByText('分镜表', { exact: false }).first().waitFor()
  const p = (await state()).project
  assert.deepEqual(
    p.shots.map((s) => s.mv.start),
    [0, 96],
  )
  assert(p.shots[0].english.includes('red lantern'))
  assert.equal(p.mv.tracks[0].at, 1.5)
  assert.equal(p.mv.sourceGain, 0)
  assert.equal(p.mv.sections[0].label, '序章')
  for (const shot of p.shots) {
    const upload = await fetch(
      app + '/upload?' + new URLSearchParams({ project, shot: shot.id, name: 'clip.mp4' }),
      {
        method: 'POST',
        headers: { origin: app, 'X-ShotWeave': '1' },
        body: fs.readFileSync(file('clip.mp4')),
      },
    )
    assert(upload.ok, await upload.text())
  }
  await page.goto(app + '/?page=edit')
  await page.locator('video').first().waitFor()
  await page.locator('.transport .play').click()
  await page.waitForFunction(() => document.querySelector('.workspace audio').currentTime > 4.2)
  const playback = await page.evaluate(() => ({
    video: [...document.querySelectorAll('.workspace video')].filter((v) => !v.paused).map((v) => v.volume),
    audio: [...document.querySelectorAll('.workspace audio')].map((v) => ({
      time: v.currentTime,
      loop: v.loop,
    })),
  }))
  console.log('cross-cut', playback)
  assert.deepEqual(playback.video, [0])
  assert(playback.audio.length === 2 && !playback.audio[0].loop && playback.audio[0].time < 5)
  assert((await page.locator('.bgm').innerText()).includes('归航'))
  await capture('edit')
  await page.locator('.bar nav').getByText('音乐 MV', { exact: true }).click()
  await button('退出 MV 混音并恢复原配乐').click()
  await button('恢复原配乐').click()
  await button('设为主音乐').waitFor()
  const restored = (await state()).project
  assert.equal(restored.music, '')
  assert.equal(restored.mv, undefined)
  assert.equal(restored.shots.length, 2)
  assert.deepEqual(error, [])
  console.log('Music browser workflow passed')
} catch (e) {
  if (page) {
    console.log(
      await page
        .locator('body')
        .innerText()
        .catch(() => 'no body'),
      error,
    )
    await capture('error')
  }
  throw e
} finally {
  await browser?.close()
  if (app)
    await fetch(app + '/api', {
      method: 'POST',
      headers: { origin: app, 'X-ShotWeave': '1' },
      body: JSON.stringify({ name: 'shutdown', args: {} }),
    }).catch(() => {})
  if (child && child.exitCode === null) await once(child, 'exit')
  assert(
    path.dirname(home) === path.resolve(os.tmpdir()) &&
      path.basename(home).startsWith('shotweave-mv-browser-'),
  )
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 4 })
}
