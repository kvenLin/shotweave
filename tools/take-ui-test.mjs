// Browser smoke test against an isolated project. All clips are synthetic FFmpeg test patterns.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright-core'

const home = fs.mkdtempSync(path.resolve('.test-take-ui-'))
const project = randomUUID()
const dir = path.join(home, 'projects', project)
const file = (rel) => path.join(dir, rel)
const stamp = new Date().toISOString()
let service, browser
try {
  fs.mkdirSync(file('media'), { recursive: true })
  fs.mkdirSync(file('thumb'))
  const names = ['海边初见', '候船', '逆光远眺', '落日余晖', '港湾', '海面风起']
  const assets = names.map((name, i) => {
    const id = randomUUID()
    const asset = {
      id,
      name: name + '.mp4',
      kind: 'video',
      file: 'media/' + id + '.mp4',
      thumbnail: 'thumb/' + id + '.jpg',
      width: 320,
      height: 180,
      duration: 2,
      review: 'pending',
      note: '',
      created: stamp,
    }
    execFileSync(
      'ffmpeg',
      [
        '-nostdin',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=s=320x180:d=2:r=24,hue=h=' + 60 * i,
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        file(asset.file),
        '-frames:v',
        '1',
        file(asset.thumbnail),
      ],
      { windowsHide: true },
    )
    return asset
  })
  const [current, shared, discarded, extra, reserved, compare] = assets.map((a) => a.id)
  const makeShot = (title, ids) => ({
    id: randomUUID(),
    title,
    description: '',
    english: '',
    dialogue: '',
    notes: '',
    seconds: 2,
    mode: 'text',
    model: 'auto',
    seed: 123,
    steps: 8,
    style: '电影写实',
    refs: [],
    prompt: '',
    images: [],
    takes: ids,
    take: ids.at(-1),
    trimIn: 0.25,
    trimOut: 1.75,
    volume: 0.8,
    feedback: '',
    review: 'approved',
  })
  const shots = [makeShot('逆光走向码头', assets.map((a) => a.id).reverse()), makeShot('候船', [shared])]
  fs.writeFileSync(
    file('project.json'),
    JSON.stringify({
      id: project,
      title: '潮汐',
      ratio: '16:9',
      look: '',
      script: '',
      scriptReview: 'pending',
      scriptNote: '',
      idea: '',
      rev: 5,
      shots,
      updated: stamp,
      assets,
      rights: ['read'],
      exports: [],
      music: '',
      musicGain: 0.5,
    }),
  )
  service = spawn(process.execPath, [path.resolve(process.argv[2] || 'dist', 'main.cjs'), 'serve'], {
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'inherit'],
    env: {
      ...process.env,
      SHOTWEAVE_HOME: home,
      SHOTWEAVE_PORT: String(31000 + Math.floor(Math.random() * 16000)),
    },
  })
  const ticket = path.join(home, 'bridge.json')
  for (let i = 0; i < 120 && !fs.existsSync(ticket) && service.exitCode === null; i++) await delay(100)
  const { url, pid } = JSON.parse(fs.readFileSync(ticket, 'utf8'))
  assert.equal(pid, service.pid)
  const read = () => JSON.parse(fs.readFileSync(file('project.json'), 'utf8'))
  const first = () => read().shots[0]
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1350, height: 840 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(6000)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const dialog = (name) => page.getByRole('dialog', { name, exact: true })
  const choose = (name) => page.getByRole('checkbox', { name, exact: true })
  const shot = async (name) => {
    if (process.env.SHOTWEAVE_UI_SHOTS) {
      fs.mkdirSync('artifacts', { recursive: true })
      await page.screenshot({ path: 'artifacts/take-ui-' + name + '.png', animations: 'disabled' })
    }
  }
  const confirm = async () => {
    await button('确认删除').click()
    await button('确认删除').waitFor({ state: 'hidden' })
    const alert = page.getByRole('alert')
    await alert.waitFor()
    assert.match(await alert.innerText(), /已移除/)
    await alert.click()
  }
  const manager = dialog('管理视频版本')
  await page.goto(url + '/?page=edit')
  await page
    .locator('.stage video')
    .first()
    .evaluate((v) => v.play())
  await page.locator('.take-thumb').first().hover()
  await shot('editor')
  await button('删除 V06').click()
  await button('取消').click()
  assert.equal(first().takes.length, 6)
  assert.equal(first().take, current)
  await button('同帧对比').click()
  await shot('compare')
  await button('删除 B 片').click()
  await confirm()
  await dialog('同帧对比').waitFor({ state: 'hidden' })
  assert(!first().takes.includes(compare))
  assert.equal(first().take, current)
  await button('管理视频版本').click()
  await button('预览 V02').click()
  await manager.locator('video').evaluate((v) => v.play())
  await button('全选未选用版本').click()
  assert.equal(await manager.locator('input:checked').count(), 4)
  assert.equal(await choose('选择 V01 当前选片').isChecked(), false)
  await button('清空选择').click()
  await choose('选择 V02').check()
  await choose('选择 V03').check()
  await shot('manager')
  await page.setViewportSize({ width: 480, height: 825 })
  await shot('narrow')
  assert(await manager.locator('.body').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await page.setViewportSize({ width: 1350, height: 840 })
  await button('删除所选 · 2').click()
  await page.getByText('保留素材', { exact: true }).waitFor()
  await shot('confirm')
  await confirm()
  assert.deepEqual(first().takes, [reserved, extra, current])
  assert.equal(first().take, current)
  assert.equal(first().review, 'approved')
  assert.equal(first().trimIn, 0.25)
  assert.equal(read().shots[1].take, shared)
  assert(fs.existsSync(file('media/' + shared + '.mp4')))
  assert(!fs.existsSync(file('media/' + discarded + '.mp4')))
  assert.equal(await button('预览 V05').getAttribute('aria-pressed'), 'true')
  await page.keyboard.press('Escape')
  await button('视频生成').click()
  await button('管理视频版本').click()
  await manager.getByRole('button', { name: '删除 V04', exact: true }).click()
  await confirm()
  assert.deepEqual(first().takes, [reserved, current])
  await page.keyboard.press('Escape')
  await page.goto(url + '/?page=edit')
  await button('删除 V05').click()
  await confirm()
  assert.deepEqual(first().takes, [current])
  await button('管理视频版本').click()
  assert(await button('全选未选用版本').isDisabled())
  await choose('选择 V01 当前选片').check()
  await button('删除所选 · 1').click()
  await page.getByText(/包含当前选片/).waitFor()
  await shot('current')
  await confirm()
  assert.deepEqual(first().takes, [])
  assert.equal(first().take, '')
  assert.equal(first().review, 'pending')
  assert.equal(read().shots[1].take, shared)
  await manager.waitFor({ state: 'hidden' })
  assert.equal(await page.locator('.stage video').count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    'Take management verified in Chrome: cancel, compare, batch, retained media, stable numbers, production and clearing last take.',
  )
} finally {
  await browser?.close()
  if (service?.exitCode === null) service.kill()
  for (let i = 0; i < 60 && service?.exitCode === null && !service.signalCode; i++) await delay(50)
  if (!service || service.exitCode !== null || service.signalCode)
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 })
}
