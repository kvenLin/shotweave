// A disposable project served by the built app. No generation and no user profile.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright-core'

const home = fs.mkdtempSync(path.resolve('.test-acting-ui-'))
const id = randomUUID()
const dir = path.join(home, 'projects', id)
const project = path.join(dir, 'project.json')
const shot = {
  id: randomUUID(),
  title: '车站',
  description: '她等着答复',
  english: 'She waits by the door.',
  dialogue: '乙：我明天走。',
  roles: ['乙'],
  notes: '',
  seconds: 5,
  mode: 'text',
  modeSource: 'manual',
  model: 'auto',
  seed: 100,
  steps: 8,
  style: '电影写实',
  refs: [],
  prompt: '',
  images: [],
  takes: [],
  take: '',
  trimIn: 0,
  trimOut: 0,
  volume: 1,
  feedback: '',
  review: 'pending',
}
let service, browser
try {
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(
    project,
    JSON.stringify({
      id,
      title: '表演回归',
      ratio: '16:9',
      look: '',
      script: '我明天走。',
      scriptReview: 'pending',
      scriptNote: '',
      idea: '',
      rev: 1,
      shots: [shot],
      updated: new Date().toISOString(),
      assets: [],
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
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1300, height: 820 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(6000)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const edit = async () => {
    await page.goto(url + '/?page=board')
    await page.locator('.shot-name').first().click()
    await page.locator('.acting-editor > summary').click()
  }
  await edit()
  await page.getByLabel('出镜角色').fill('甲、乙')
  await page.getByLabel('景别').selectOption('close')
  await page.getByLabel('写实肤质').selectOption('rain')
  await page.getByLabel('人物目的与掩饰').fill('想让他留下')
  await button('添加表演节拍').click()
  await page.getByLabel('触发对白').selectOption('1')
  await page.getByLabel('触发词').fill('明天')
  await page.getByLabel('可见动作').fill('Her fingers pause.')
  await page.locator('.acting-beat summary').click()
  await button('AU7 眼睑收紧').click()
  for (const width of [1300, 480]) {
    await page.setViewportSize({ width, height: 820 })
    assert(await page.locator('.acting-editor').evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  }
  const save = async () => {
    await button('保存分镜').click()
    await page.locator('.acting-editor').waitFor({ state: 'hidden' })
  }
  await save()
  const read = () => JSON.parse(fs.readFileSync(project, 'utf8')).shots[0]
  assert.deepEqual(read().roles, ['甲', '乙'])
  assert.deepEqual(read().acting.beats[0].au, ['AU7'])
  await page.setViewportSize({ width: 1300, height: 820 })
  await page.goto(url + '/?page=generate')
  const text = await page.getByLabel('MiniMax H3 原文').inputValue()
  assert.match(text, /rain beads/)
  assert.match(text, /Subject 2.*Her fingers pause.*eyelids narrow/)
  assert.equal(text.split('我明天走。').length, 2)
  await edit()
  assert.equal(await page.getByLabel('触发词').inputValue(), '明天')
  await button('清除本镜表演设计').click()
  await save()
  assert.equal(read().acting, null)
  assert.deepEqual(errors, [])
  console.log('Acting editor verified in Chrome: save, narrow layout, actual H3 preview, reopen, reset.')
} finally {
  await browser?.close()
  if (service?.exitCode === null) service.kill()
  for (let i = 0; i < 60 && service?.exitCode === null && !service.signalCode; i++) await delay(50)
  if (!service || service.exitCode !== null || service.signalCode)
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 })
}
