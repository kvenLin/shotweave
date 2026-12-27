import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { chromium } from 'playwright-core'

// This fixture uses a paused, disposable workbench and no motion source or inference.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shotweave-frame-ui-'))
const executablePath = [
  process.env.SHOTWEAVE_BROWSER,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find((f) => f && fs.existsSync(f))
let child, browser, page
const capture = async (name) => {
  if (page && process.env.SHOTWEAVE_UI_EVIDENCE)
    await page.screenshot({ path: path.join(process.env.SHOTWEAVE_UI_EVIDENCE, 'review-' + name + '.png') })
}
try {
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ paused: true }))
  child = spawn(process.execPath, ['dist/main.cjs', 'serve'], {
    windowsHide: true,
    env: {
      ...process.env,
      SHOTWEAVE_HOME: home,
      SHOTWEAVE_PORT: String(31000 + Math.floor(Math.random() * 18000)),
    },
  })
  child.stderr.on('data', (d) => process.stderr.write(d))
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(() => {
      throw Error('startup failed')
    }),
  ])
  const app = JSON.parse(fs.readFileSync(path.join(home, 'bridge.json'), 'utf8')).url
  const call = async (name, args) => {
    const res = await fetch(app + '/api', {
      method: 'POST',
      headers: { origin: app, 'X-ShotWeave': '1' },
      body: JSON.stringify({ name, args }),
    })
    const result = await res.json()
    assert(res.ok, result.error)
    return result
  }
  const { project, shots, inbox } = await call('create_project', {
    title: '连续动作测试',
    shots: [{ title: '测试片段', description: '逐帧检查' }],
  })
  const filename = 'sample.mp4',
    file = path.join(inbox, filename)
  if (process.env.SHOTWEAVE_REVIEW_FIXTURE) fs.copyFileSync(process.env.SHOTWEAVE_REVIEW_FIXTURE, file)
  else
    execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=480x270:rate=24',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=250:duration=3.05',
        '-frames:v',
        '73',
        '-c:v',
        'libx264',
        '-c:a',
        'aac',
        file,
      ],
      { windowsHide: true },
    )
  await call('attach_media', { project, shot: shots[0], filename })
  const before = await call('get_project', { project })
  assert(!before.shots[0].motion)
  browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--disable-gpu', '--disable-background-networking', '--mute-audio'],
  })
  page = await browser.newPage({ viewport: { width: 1440, height: 920 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(8500)
  await page.route('**/*', (route) =>
    route
      .request()
      .url()
      .startsWith(app + '/')
      ? route.continue()
      : route.abort(),
  )
  const button = (name) => page.getByRole('button', { name, exact: true })
  const view = page.locator('.frame-review')
  const ready = async (n) => {
    await page.waitForFunction((f) => {
      const review = document.querySelector('.frame-review')
      const img = review?.querySelector('.frame-viewer img')
      return (
        review?.getAttribute('aria-busy') === 'false' &&
        img?.naturalWidth > 0 &&
        (f == null || review.querySelector('output')?.textContent.startsWith('F' + f + '　'))
      )
    }, n ?? null)
    assert.equal(await view.locator('[role=alert]').count(), 0)
  }
  const jump = async (n) => {
    await page.getByLabel('原片帧号').fill(String(n))
    await button('跳帧').click()
    await ready(n)
  }
  await page.goto(app + '/?page=edit')
  await button('逐帧审片').click()
  await ready(0)
  await button('F11').click()
  await button('下一帧').click()
  await ready(12)
  await page.keyboard.press('ArrowLeft')
  await ready(11)
  await jump(22)
  await button('标记起点').click()
  await jump(46)
  await view.getByText(/24 帧 · 1.000 秒/).waitFor()
  assert.equal(await view.locator('.frame-viewer img').count(), 2)
  await capture('desktop')
  await button('对照起点').click()
  assert.equal(await view.locator('.frame-viewer img').count(), 1)
  await button('对照起点').click()
  await button('12 fps').click()
  await ready(46)
  await button('下一张').click()
  await ready(48)
  await button('8 fps').click()
  await ready(48)
  await jump(22)
  await button('PNG 细查').click()
  await ready(22)
  assert((await view.locator('.frame-viewer img').getAttribute('src')).startsWith('data:image/png;'))
  await button('0.5×').click()
  await page.waitForFunction(() => document.querySelector('.frame-review video').currentTime > 1.03)
  await button('回到逐帧').click()
  await ready()
  const delta = await view.evaluate((v) =>
    Math.abs(v.querySelector('video').currentTime - Number(v.querySelector('input[name=frame]').value) / 24),
  )
  assert(delta < 1 / 24 + 0.00001)
  await jump(72)
  assert(await button('下一帧').isDisabled())
  await jump(0)
  assert(await button('上一帧').isDisabled())
  await page.setViewportSize({ width: 1280, height: 720 })
  await jump(22)
  await capture('laptop')
  assert(await view.evaluate((v) => v.scrollWidth <= v.clientWidth + 1))
  await page.keyboard.press('Escape')
  await view.waitFor({ state: 'detached' })
  await page.goto(app + '/?page=assets')
  await button('预览 ' + filename).click()
  await page
    .locator('[role=dialog]')
    .filter({ hasText: filename })
    .last()
    .getByRole('button', { name: '逐帧审片' })
    .click()
  await ready(0)
  await page.keyboard.press('Escape')
  await view.waitFor({ state: 'detached' })
  assert(await page.locator('.assetView video').isVisible())
  assert.deepEqual(await call('get_project', { project }), before)
  assert.deepEqual(errors, [])
  console.log(
    'Frame review: editor, library, pagination, jumps, marker, sampling, PNG, replay, read-only state verified',
  )
} catch (e) {
  if (page)
    console.error(
      (
        await page
          .locator('body')
          .innerText()
          .catch(() => '')
      )?.slice(-580),
    )
  await capture('error')
  throw e
} finally {
  await browser?.close()
  if (child && child.exitCode === null) {
    child.kill()
    await once(child, 'exit')
  }
  assert.equal(path.dirname(home), path.resolve(os.tmpdir()))
  assert(path.basename(home).startsWith('shotweave-frame-ui-'))
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 4 })
}
