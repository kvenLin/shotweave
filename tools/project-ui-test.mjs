// Browser smoke test for the project manager. Uses ONLY a disposable, seeded workspace.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright-core'

const home = fs.mkdtempSync(path.resolve('.test-project-ui-'))
const write = (file, value) => {
  const dest = path.join(home, file)
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  fs.writeFileSync(dest, JSON.stringify(value))
}
const at = (index) => new Date(Date.now() - index * 60000).toISOString()
// Search matches each word across both titles and IDs. A random UUID could
// contain "14" or "124" and add unrelated rows to the search below.
const fixtureId = (i) => 'f00df00d-0000-4000-8000-' + i.toString(16).padStart(12, '0')
const ids = Array.from({ length: 15 }, (_, i) => fixtureId(i))
const [active, target, busy] = ids
const filmName = '海岸-1080P-1234abcd.mp4'
const filmPath = path.join(home, 'exports', filmName)
write('exports/' + filmName, 'dummy export')
for (const [i, id] of ids.entries()) {
  write('projects/' + id + '/project.json', {
    id,
    title: ['椿庭', '夏潮', '画境'][i] || '旅途 · 第 ' + i + ' 幕',
    idea: '',
    script: '',
    look: '',
    ratio: ['2.39:1', '16:9', '9:16'][i % 3],
    rev: 1,
    updated: at(i),
    shots: [],
    assets: [],
    scriptReview: 'pending',
    scriptNote: '',
    music: '',
    musicGain: 1,
    rights: id === active ? ['read', 'generate'] : ['read'],
    exports:
      id === target ? [{ id: randomUUID(), name: filmName, path: filmPath, when: at(i), duration: 12 }] : [],
    imageTasks:
      id === busy || id === target
        ? [
            {
              id: randomUUID(),
              target: 'portrait',
              role: '掌柜',
              note: '绘制半身像',
              state: id === busy ? 'claimed' : 'pending',
              created: at(i),
              updated: at(i),
              expires: Date.now() + 600000,
            },
          ]
        : [],
  })
}
write('active.json', active)
write(
  'jobs.json',
  Array.from({ length: 126 }, (_, i) => ({
    id: fixtureId(0x1000 + i),
    project: i === 125 ? target : active,
    title: i === 125 ? '旧任务 · 夏潮' : '普通任务 ' + i,
    shot: '',
    created: at(i),
    updated: at(i),
    state: i === 125 ? 'failed' : 'done',
    progress: 1,
    message: '渲染测试',
    actor: 'human',
    action: 'video',
    recipe: {},
  })),
)
write(
  'activity.json',
  Array.from({ length: 91 }, (_, i) => ({
    actor: i === 90 ? 'agent' : 'human',
    project: i === 90 ? target : active,
    action: '导入素材',
    detail: i === 90 ? '旧记录 · 夏潮' : '日志 ' + i,
    at: at(i),
  })),
)

const service = spawn(process.execPath, [path.resolve(process.argv[2] || 'dist', 'main.cjs'), 'serve'], {
  env: {
    ...process.env,
    SHOTWEAVE_HOME: home,
    SHOTWEAVE_PORT: String(28000 + Math.floor(Math.random() * 20000)),
  },
  stdio: ['ignore', 'ignore', 'inherit'],
  windowsHide: true,
})
let browser
try {
  const file = path.join(home, 'bridge.json')
  for (let i = 0; i < 120 && !fs.existsSync(file) && service.exitCode === null; i++) await delay(100)
  const { url, pid } = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal(pid, service.pid)
  const state = async () => (await fetch(url + '/state')).json()
  assert.equal((await state()).project.id, active)
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1340, height: 830 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(5500)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const shot = async (name) => {
    if (process.env.SHOTWEAVE_UI_SHOTS) {
      fs.mkdirSync('artifacts', { recursive: true })
      await page.screenshot({ path: 'artifacts/project-ui-' + name + '.png', animations: 'disabled' })
    }
  }
  const checkFit = async () => {
    const list = page.locator('.project-desk')
    assert(
      await list.evaluate((el) =>
        [el, ...el.querySelectorAll('.project-list, article')].every(
          (v) => v.scrollWidth <= v.clientWidth + 1,
        ),
      ),
    )
  }
  await page.goto(url)
  await page.locator('.switcher').click()
  await page.getByLabel('搜索项目', { exact: true }).fill('夏潮')
  assert.equal(await page.locator('.quick-projects .scroll button').count(), 1)
  await page.locator('.project-menu').getByText('项目管理', { exact: false }).click()
  await button('下一页').click()
  assert.equal(await page.locator('.project-item').count(), 3)
  await button('上一页').click()
  await checkFit()
  await shot('list')
  await page.getByLabel('筛选项目').selectOption('busy')
  assert.equal(await page.locator('.project-item').count(), 1)
  await button('删除 画境').click()
  assert(await button('永久删除').isDisabled())
  await page.keyboard.press('Escape')
  await page.getByLabel('筛选项目').selectOption('films')
  assert.equal(await page.locator('.project-item').count(), 1)
  await page.getByLabel('筛选项目').selectOption('all')
  const find = page.getByLabel('搜索项目名、编号或画幅')
  const all = page.getByLabel('全选筛选结果')
  const pick = (title) => page.getByRole('checkbox', { name: '选择 ' + title, exact: true })
  assert(await pick('画境').isDisabled())
  await all.check()
  await button('删除所选（14）').click()
  assert.equal(await page.locator('.project-removals > div').count(), 14)
  assert.equal(await page.locator('.project-removals').getByText('画境').count(), 0)
  assert.equal(await page.locator('.project-removals').getByText('当前').count(), 1)
  await button('取消').click()
  await button('清空选择').click()
  assert.equal((await state()).projects.length, 15)
  await pick('旅途 · 第 3 幕').check()
  await button('下一页').click()
  await pick('旅途 · 第 14 幕').check()
  await button('上一页').click()
  assert(await pick('旅途 · 第 3 幕').isChecked())
  await shot('selected')
  await find.fill('第 14 幕')
  await page.getByText('含筛选范围外 1 项', { exact: false }).waitFor()
  await page.setViewportSize({ width: 390, height: 720 })
  await checkFit()
  await shot('narrow-selection')
  await button('删除所选（2）').click()
  const dialog = page.getByRole('dialog', { name: '永久删除 2 个项目' })
  assert.equal(await dialog.getByRole('textbox').count(), 0)
  await dialog.getByText('筛选范围外', { exact: true }).waitFor()
  assert.deepEqual(await dialog.locator('.project-removals strong').allTextContents(), [
    '旅途 · 第 3 幕',
    '旅途 · 第 14 幕',
  ])
  await shot('narrow-batch')
  await page.setViewportSize({ width: 1340, height: 830 })
  await shot('batch')
  await button('永久删除 2 个项目').click()
  await page.getByText('已删除 2 个项目').click()
  assert.equal((await state()).projects.length, 13)
  for (const i of [3, 14]) assert(!fs.existsSync(path.join(home, 'projects', ids[i])))
  assert.equal((await state()).project.id, active)
  await find.fill('旅途')
  await all.check()
  await button('删除所选（10）').waitFor()
  await all.uncheck()
  assert.equal(await page.locator('.project-item.marked').count(), 0)
  await find.fill('夏潮')
  await button('任务 2').click()
  await page.getByText('旧任务 · 夏潮').waitFor()
  assert.equal(await page.getByLabel('查看项目').inputValue(), target)
  assert.equal((await state()).project.id, active)
  assert.equal(await page.locator('.queue-job').count(), 2)
  await shot('tasks')
  await page.getByLabel('筛选任务状态').selectOption('failed')
  assert.equal(await page.locator('.queue-job').count(), 1)
  await button('操作记录').click()
  await page.getByText('旧记录 · 夏潮').waitFor()
  await shot('audit')
  await page.getByLabel('查看项目').selectOption('')
  // The batch deletion above adds one workspace-level audit entry.
  await page.getByText('共 92 项').waitFor()
  await page.getByLabel('筛选操作人').selectOption('agent')
  assert.equal(await page.locator('.history-entry').count(), 1)
  await button('任务').click()
  await page.getByText('共 128 项').waitFor()
  await button('下一页').click()
  await page.getByText('2 / 7').waitFor()
  await page.getByLabel('搜索任务、编号或项目').fill('旧任务')
  assert.equal(await page.locator('.queue-job').count(), 1)
  await page.getByLabel('查看项目').selectOption(active)
  await page.getByText('没有符合条件的记录').waitFor()
  await page.getByLabel('筛选任务状态').selectOption('done')
  await page.getByLabel('搜索任务、编号或项目').fill('普通任务 124')
  await page.getByText('普通任务 124').waitFor()
  assert.equal(await page.locator('.queue-job').count(), 1)
  await button('项目管理').click()
  await button('操作记录 1').click()
  await page.getByText('旧记录 · 夏潮').waitFor()
  await button('项目管理').click()
  await page.setViewportSize({ width: 460, height: 730 })
  await checkFit()
  await shot('narrow')
  await button('任务 2').click()
  await page.getByText('旧任务 · 夏潮').waitFor()
  await checkFit()
  await shot('narrow-queue')
  await button('项目管理').click()
  await button('重命名 夏潮').click()
  await page.getByLabel('项目名称').fill('潮汐')
  await button('保存名称').click()
  await page.getByText('项目已重命名').click()
  await find.fill('潮汐')
  await button('打开').click()
  await page.locator('.switcher').getByText('潮汐').waitFor()
  await page.setViewportSize({ width: 1200, height: 750 })
  await page.locator('.switcher').click()
  await page.locator('.project-menu').getByText('项目管理', { exact: false }).click()
  await button('删除 潮汐').click()
  const exports = page.getByRole('checkbox', { name: /同时删除导出目录/ })
  assert.equal(await exports.isChecked(), false)
  assert.equal(await page.getByRole('dialog', { name: '永久删除项目' }).getByRole('textbox').count(), 0)
  assert(await button('永久删除').isEnabled())
  await shot('delete')
  await exports.check()
  await button('永久删除').click()
  await page.getByText('项目已删除').waitFor()
  assert.equal((await state()).project.id, active)
  assert(!fs.existsSync(path.join(home, 'projects', target)))
  assert(!fs.existsSync(filmPath))
  assert(fs.existsSync(path.join(home, 'projects', busy)))
  await page.keyboard.press('Escape')
  await button('任务队列').click()
  await page.getByText('共 126 项').waitFor()
  await page.getByLabel('搜索任务、编号或项目').fill('夏潮')
  await page.getByText('没有符合条件的记录').waitFor()
  await button('操作记录').click()
  await page.getByLabel('搜索操作、详情或项目').fill('夏潮')
  await page.getByText('没有符合条件的记录').waitFor()
  await button('关闭').click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  const right = (name) => page.getByRole('checkbox', { name, exact: true })
  const openPermissions = async () => {
    await button('配置 MCP 权限').click()
    await right('图片生成').waitFor()
  }
  await openPermissions()
  assert(await right('图片生成').isChecked())
  assert(await right('视频生成').isChecked())
  assert.equal(await right('生成').count(), 0)
  await shot('permissions')
  for (const [image, video] of [
    [false, true],
    [true, false],
    [false, false],
  ]) {
    await right('图片生成').setChecked(image)
    await right('视频生成').setChecked(video)
    await button('保存设置').click()
    await right('图片生成').waitFor({ state: 'hidden' })
    await page.reload()
    await openPermissions()
    assert.equal(await right('图片生成').isChecked(), image)
    assert.equal(await right('视频生成').isChecked(), video)
  }
  assert.deepEqual((await state()).project.rights, ['read'])
  assert.deepEqual(errors, [])
  console.log(
    'Project browser flow verified: history, pagination, blocking, rename, switch, single and cross-page batch cleanup.',
  )
} finally {
  await browser?.close()
  if (service.exitCode === null) service.kill()
  for (let i = 0; i < 60 && service.exitCode === null && !service.signalCode; i++) await delay(50)
  if (service.exitCode !== null || service.signalCode)
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 })
}
