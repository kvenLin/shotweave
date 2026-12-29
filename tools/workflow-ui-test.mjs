import assert from 'node:assert/strict'
import { deskFixture } from './desk-fixture.mjs'
await deskFixture('workflow', {}, async ({ api, first, second, context, page, errors, capture, url }) => {
  const a = await api(first, 'create_project', {
    title: '海上来信',
    idea: '信送到灯塔时，最后一艘渡轮刚好离港。',
    shots: ['灯塔亮起', '信使上岸', '渡轮离开'].map((title) => ({ title, english: 'A boat at the harbor.' })),
  })
  const b = await api(second, 'create_project', { title: '小城相册', workflow: { mode: 'auto' } })
  const { project } = a
  const info = () => api(first, 'get_workflow', { project })
  const other = await context.newPage()
  const entry = (space) => url + '/?page=workflow&space=' + space
  const desk = page.locator('.flow-desk')
  const button = (name) => desk.getByRole('button', { name, exact: true })
  await Promise.all([page.goto(entry(first)), other.goto(entry(second))])
  await desk.getByText('海上来信', { exact: true }).waitFor()
  await other.locator('.flow-head').getByText('小城相册').waitFor()
  assert((await desk.innerText()).includes('协作模式'))
  await button('流程设置').click()
  await desk.getByRole('button', { name: /专业导演模式/ }).click()
  await desk.getByRole('checkbox', { name: '逐镜参考图' }).uncheck()
  await desk.getByRole('checkbox', { name: /信使上岸/ }).check()
  await button('添加节点').click()
  await desk.getByLabel('节点名称').fill('核对码头站位')
  await desk.getByLabel('审核要求').fill('信使站在画面左侧，右手拿信。')
  await desk.getByLabel('制作要求').fill('保持海岸冷色调。')
  await desk.locator('..').evaluate((node) => (node.scrollTop = 0))
  await capture('settings')
  await button('保存设置').click()
  await desk.locator('.flow-items').waitFor()
  let flow = await info()
  assert.equal(flow.mode, 'director')
  assert.deepEqual(flow.pilots, [a.shots[1]])
  assert.equal(flow.enabled.frames, false)
  assert.equal(flow.milestones[0].title, '核对码头站位')
  assert.equal(flow.brief, '保持海岸冷色调。')
  await desk.getByRole('checkbox', { name: '选择 剧本与创意' }).check()
  await desk.getByRole('checkbox', { name: '选择 分镜设计' }).check()
  await desk.getByLabel('审核意见').fill('调整出发时间')
  await button('退回修改').click()
  await desk.locator('.flow-item.changes').first().waitFor()
  assert.equal((await info()).items.filter((r) => r.state === 'changes').length, 2)
  await desk.locator('.flow-name').filter({ hasText: '分镜设计' }).click()
  await desk.getByText('调整出发时间', { exact: false }).first().waitFor()
  await capture('review')
  await desk.locator('.flow-name').filter({ hasText: '分镜设计' }).click()
  for (const label of ['剧本与创意', '分镜设计'])
    await desk.getByRole('checkbox', { name: '选择 ' + label }).check()
  await button('通过所选 · 2').click()
  await page.getByRole('button', { name: '通过并继续', exact: true }).click()
  await button('一键通过待审核 · 1').click()
  await desk.locator('.flow-item.approved').nth(2).waitFor()
  flow = await info()
  assert.equal(flow.items.filter((r) => r.state === 'approved').length, 3)
  assert.equal(flow.items.filter((r) => r.state === 'missing').length, 3)
  await api(first, 'configure_workflow', { project, revision: flow.revision, mode: 'auto' })
  await button('保留原设置').click()
  await desk.locator('.flow-proposal').waitFor({ state: 'detached' })
  assert.equal((await info()).mode, 'director')
  await button('暂停本项目').click()
  await button('继续本项目').waitFor()
  assert.equal((await info()).suspended, true)
  assert.equal((await api(second, 'get_workflow', { project: b.project })).suspended, false)
  await button('继续本项目').click()
  await button('暂停本项目').waitFor()
  const selected = await api(first, 'open_studio', {
    project,
    show: false,
    page: 'workflow',
    review: { revision: (await info()).revision, keys: ['board'] },
  })
  await page.goto(selected.url)
  await desk.getByRole('checkbox', { name: '选择 分镜设计' }).waitFor()
  assert(await desk.getByRole('checkbox', { name: '选择 分镜设计' }).isChecked())
  assert.equal(await desk.locator('input:checked').count(), 1)
  await page.goto(entry(first))
  await desk.getByText('海上来信', { exact: true }).waitFor()
  assert.equal(await desk.locator('.flow-item.approved').count(), 3)
  await page.keyboard.press('Escape')
  for (const width of [940, 1000, 1060, 1180, 1250, 1330, 1440, 1580]) {
    await page.setViewportSize({ width, height: 800 })
    const dims = await page.locator('.bar').evaluate((el) => {
      const list = [...el.children]
        .filter((n) => n.matches('.left,nav,.actions'))
        .map((n) => n.getBoundingClientRect())
      return [el.scrollWidth, el.clientWidth, list[1].left - list[0].right, list[2].left - list[1].right]
    })
    assert(dims[0] <= dims[1] + 1 && dims[2] >= -1 && dims[3] >= -1, JSON.stringify({ width, dims }))
  }
  await page.setViewportSize({ width: 1060, height: 740 })
  await page.getByRole('button', { name: '制作流程', exact: true }).click()
  await desk.waitFor()
  await capture('compact')
  await page.keyboard.press('Escape')
  await page.locator('.switcher').click()
  const opened = context.waitForEvent('page')
  await page.getByRole('button', { name: '在独立控制台打开', exact: true }).click()
  const tab = await opened
  await tab.locator('.flow-head').getByText('海上来信').waitFor()
  assert.notEqual(new URL(tab.url()).searchParams.get('space'), first)
  await api(second, 'switch_project', { project }, false)
  await other.locator('.switcher').getByText('海上来信').waitFor()
  await api(second, 'switch_project', { project: b.project }, false)
  await other.locator('.switcher').getByText('小城相册').waitFor()
  assert.equal((await api(first, 'list_projects')).active, project)
  assert.deepEqual(errors, [])
  console.log(
    'Workflow UI: custom gates, pilot, approval, rejection, one-click review, proposal, reload and three independent tabs passed.',
  )
})
