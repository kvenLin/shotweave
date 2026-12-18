import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'

// Check a real handoff without changing the project's edit or review state.
async function checkCut(page, video, first, second) {
  const preload = await page.locator('.stage video[aria-hidden=true]').elementHandle()
  await page.waitForFunction(
    ({ v, at }) => v.readyState >= 3 && !v.seeking && Math.abs(v.currentTime - at) < 0.001,
    { v: preload, at: second.trimIn },
  )
  assert(await preload.evaluate((v, id) => v.paused && v.muted && v.src.endsWith('/' + id), second.take))
  await video.evaluate(
    (v, at) => {
      v.currentTime = at
    },
    Math.max(first.trimIn, first.trimOut - 0.8),
  )
  await page.waitForFunction(() => {
    const v = document.querySelector('.stage video:not([aria-hidden])')
    return v.readyState >= 3 && !v.seeking
  })
  const result = await preload.evaluate(async (next) => {
    const music = document.querySelector('.stage audio')
    const interruptions = []
    const record = (event) => interruptions.push(event.type)
    for (const type of ['waiting', 'seeking']) next.addEventListener(type, record)
    music?.addEventListener('pause', record)
    const started = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('镜头未连续播放')), 4500)
      next.addEventListener(
        'playing',
        () => {
          clearTimeout(timeout)
          resolve({
            reused: next === document.querySelector('.stage video:not([aria-hidden])'),
            volume: next.volume,
            muted: next.muted,
            music: !music || !music.paused,
            interruptions,
          })
        },
        { once: true },
      )
    })
    document.querySelector('.transport .play').click()
    try {
      return await started
    } finally {
      for (const type of ['waiting', 'seeking']) next.removeEventListener(type, record)
      music?.removeEventListener('pause', record)
    }
  })
  assert.deepEqual(result, {
    reused: true,
    volume: second.volume,
    muted: false,
    music: true,
    interruptions: [],
  })
}

mkdirSync('artifacts', { recursive: true })
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('dialog', async (d) => {
    errors.push('Native dialog ' + d.type())
    await d.dismiss()
  })
  page.setDefaultTimeout(5500)
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  page.on('console', (m) => {
    if (m.type() === 'error') console.log('Browser', m.text())
  })
  const base = 'http://127.0.0.1:' + (process.env.SHOTWEAVE_PORT || 17873)
  await page.goto(base)
  const shot = (name) => page.screenshot({ path: 'artifacts/' + name + '.png' })
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const esc = () => page.keyboard.press('Escape')
  await page.waitForSelector('.bar')
  if (await page.locator('.welcome').count()) {
    await shot('welcome')
    await click('全局素材库')
    await page.waitForSelector('.shelf-head')
    await esc()
    await click('新建项目')
    await page.locator('input[maxlength]').fill('小样')
    await esc()
  } else {
    const video = page.locator('.stage video:not([aria-hidden])')
    await video.waitFor()
    await page.waitForFunction(
      () => document.querySelector('.stage video:not([aria-hidden])')?.readyState >= 2,
    )
    await page.waitForTimeout(600)
    await shot('edit')
    await click('播放')
    await page.waitForTimeout(650)
    assert(await video.evaluate((v) => !v.paused && v.currentTime > 0.2))
    await click('暂停')
    const { project } = await (await page.request.get(base + '/state')).json()
    const [first, second] = project.shots
    if (second?.take) {
      await checkCut(page, video, first, second)
      await click('暂停')
      await click('检查与前镜的衔接')
      await page.waitForFunction(
        () =>
          document.querySelector('dialog[open] img')?.naturalWidth > 0 &&
          document.querySelector('dialog[open] audio')?.readyState >= 1,
      )
      await esc()
      await page.locator('dialog[open]').waitFor({ state: 'hidden' })
      assert.equal((await (await page.request.get(base + '/state')).json()).project.rev, project.rev)
    } else await click('下一镜')
    await page.waitForTimeout(260)
    await click('画面生成')
    await shot('generator')
    await click('检查提示词与生成')
    await page.waitForSelector('.native-prompt')
    await shot('h3')
    await click('返回素材准备')
    await page.waitForSelector('.frame-card')
    await page.waitForTimeout(300)
    await shot('prepare')
    await click('重做首帧')
    await page.waitForSelector('.image-path')
    assert(await page.getByText('Codex 内置 ImageGen').isVisible())
    assert(await page.getByRole('button', { name: '提交生图备注' }).isDisabled())
    await esc()
    await click('生成尾帧')
    await esc()
    await click('管理全片角色')
    await page.waitForSelector('.shelf-head')
    await click('全局素材')
    await click('新建角色')
    assert(await page.getByText('确认定妆照', { exact: true }).isVisible())
    await esc()
    await esc()
    await click('剧本')
    await shot('script')
    await click('分镜')
    await shot('board')
    await page.locator('.sheet-row .cell-text').first().click()
    await esc()
    await page.locator('.sheet-row').nth(1).getByText('备料').click()
    await page
      .getByRole('button', { name: /素材库/ })
      .first()
      .click()
    await page.waitForSelector('.resource')
    await page.waitForTimeout(230)
    await shot('pick')
    await page.locator('.res-preview').first().click()
    await esc()
    await esc()
    await click('作品库')
    await shot('films')
    await click('剪辑')
    await click('导出')
    assert(await page.getByText('确认导出').isDisabled())
    await esc()
    await click('设置')
    await page.waitForSelector('.diagnosis')
    await shot('settings')
    await click('工作目录')
    await click('AI 接入')
    await esc()
    await page.setViewportSize({ width: 1200, height: 720 })
    await shot('compact')
    await click('素材准备')
    await shot('prep-compact')
  }
  assert.deepEqual(errors, [])
  console.log('UI checks passed')
} finally {
  await browser.close()
}
