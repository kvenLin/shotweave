import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import metadata from '../package.json' with { type: 'json' }
import { deskFixture } from './desk-fixture.mjs'
await deskFixture(
  'art',
  { shareGlobalByDefault: true },
  async ({ api, first, second, context, page, errors, capture, url }) => {
    const { project, shots } = await api(first, 'create_project', {
      title: '潮汐剧场',
      idea: '渔港的最后一场演出。',
      shots: [
        {
          title: '灯塔下的主唱',
          description: '主唱左手握住话筒，右手拉住信使衣袖。',
          english: 'A singer pulls a sleeve on stage.',
        },
        { title: '台下的观众', english: 'The audience waves.' },
      ],
    })
    const b = await api(second, 'create_project', { title: '白露', workflow: { mode: 'auto' } })
    const entry = (space, page) => url + '/?page=' + page + '&space=' + space
    const art = page.locator('.art-desk')
    const button = (name) => art.getByRole('button', { name, exact: true })
    const accept = (name) => page.getByRole('button', { name, exact: true }).click()
    const info = () => api(first, 'get_art_direction', { project })
    const flow = () => api(first, 'get_workflow', { project })
    const noOverflow = async (selector) => {
      const overflow = await page
        .locator(selector)
        .evaluateAll((list) =>
          list
            .filter((el) => el.scrollWidth > el.clientWidth + 2)
            .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
        )
      assert.deepEqual(overflow, [])
    }
    await page.goto(entry(first, 'art'))
    await art.getByText('潮汐剧场', { exact: true }).waitFor()
    await button('演唱会现场').click()
    await art.getByLabel('风格名称').fill('海港夜场')
    await art.getByLabel('色号 1', { exact: true }).fill('#172536')
    await button('添加颜色').click()
    await art.getByLabel('色号 5', { exact: true }).fill('#C69383')
    await art.getByLabel('色号 2', { exact: true }).fill('bad')
    await button('应用到项目').click()
    await page.getByText('色号格式为 #RRGGBB').waitFor()
    assert.equal((await info()).style, undefined)
    await art.getByLabel('色号 2', { exact: true }).fill('#6D2343')
    await button('应用到项目').click()
    await button('已应用').waitFor()
    assert.equal((await info()).style.palette[4], '#C69383')
    assert((await flow()).items.some((r) => r.gate === 'art' && r.state === 'pending'))
    await noOverflow('.art-desk,.art-plan,.art-row,.art-desk .art-header,.art-tabs')
    await art.locator('..').evaluate((el) => (el.scrollTop = 0))
    await capture('style')
    await button('存入个人库').click()
    await accept('确认收藏')
    await button('查看与应用').waitFor()
    await art.getByLabel('搜索个人风格').fill('另一个活动')
    await art.getByText('没有匹配的风格').waitFor()
    await art.getByLabel('搜索个人风格').fill('海港')
    await button('查看与应用').waitFor()
    const other = await context.newPage()
    await other.goto(entry(second, 'art'))
    const quick = (name) => other.getByRole('button', { name, exact: true })
    await quick('个人风格库').click()
    await quick('查看与应用').click()
    await quick('应用到项目').click()
    await quick('已应用').waitFor()
    assert.equal((await api(second, 'get_art_direction', { project: b.project })).style.name, '海港夜场')
    assert(
      !(await api(second, 'get_workflow', { project: b.project })).items.some(
        (r) => r.gate === 'art' && r.required,
      ),
    )
    await button('查看与应用').click()
    await art.getByLabel('风格名称').fill('海港夜场 · 暖调')
    await button('更新收藏').click()
    await accept('确认更新')
    await art.getByText('海港夜场 · 暖调', { exact: true }).waitFor()
    assert.equal((await info()).style.name, '海港夜场')
    await button('分镜调度').click()
    await art.getByLabel('当前分镜').selectOption(shots[0])
    await art.getByLabel('视觉重点').fill('主唱伸出右手，信使回头。')
    await art.getByLabel('位置与遮挡').fill('主唱在画面左侧，信使在右侧。两人之间留出手臂活动空间。')
    await art.getByLabel('动作与接触').fill('左手始终持麦，右手拇指与食指捏起袖口，布料随后收紧。')
    await art.getByLabel('本镜光线').fill('追光自舞台左上落下，鼻下和衣褶投影一致。')
    await art.getByLabel('机位与景深').fill('略偏侧的双人中景，保留手腕和袖口。')
    await art.getByLabel('H3 英文调度').fill('The singer holds the microphone in her left hand.')
    await button('画面质检').click()
    await art.getByText('还没有候选或绑定的静帧').waitFor()
    await button('分镜调度').click()
    await button('保存本镜调度').click()
    await page.getByText('已保存镜头调度').waitFor()
    assert.match((await info()).shots[0].staging.action, /袖口/)
    await page.setViewportSize({ width: 1040, height: 720 })
    await noOverflow('.art-desk,.art-staging,.art-desk .art-header,.art-form')
    await art.locator('..').evaluate((el) => (el.scrollTop = 0))
    await capture('shot')
    await page.reload()
    await button('已应用').waitFor()
    await button('分镜调度').click()
    assert.match(await art.getByLabel('动作与接触').inputValue(), /袖口/)
    await button('画面质检').click()
    await art.getByRole('checkbox', { name: '直接出图后自动检查' }).check()
    await art.getByLabel('每张图额外返工').selectOption('1')
    await button('保存检查设置').click()
    await accept('确认设置')
    await page.getByText('检查设置已更新').waitFor()
    assert.equal((await info()).retries, 1)
    await button('使用指南').click()
    const guide = page.locator('.guide-desk')
    await guide.getByText('本地文档 v' + metadata.version, { exact: true }).waitFor()
    const input = guide.getByLabel('搜索插件文档')
    await input.fill('个人风格库')
    await guide.getByRole('heading', { name: '个人风格库', exact: true }).waitFor()
    await noOverflow('.guide-desk,.guide-columns, .guide-columns>article, .guide-columns>nav')
    await capture('guide')
    await input.fill('qwertypleaseignore999')
    await guide.getByText('0 条结果').waitFor()
    await guide.getByLabel('清空搜索').click()
    await guide.getByRole('button', { name: '下一节' }).click()
    await guide.getByRole('heading', { name: '镜头调度与提示词检查' }).waitFor()
    const target = (await api(first, 'search_docs', { query: '个人风格库' })).items[0]
    const direct = await api(first, 'open_studio', {
      page: 'docs',
      doc: { id: target.id, section: target.section },
      show: false,
    })
    await page.goto(direct.url)
    await guide.getByRole('heading', { name: '个人风格库', exact: true }).waitFor()
    const review = await api(first, 'open_studio', {
      project,
      shot: shots[1],
      page: 'art',
      artTab: 'shot',
      show: false,
    })
    await page.goto(review.url)
    await art.getByLabel('当前分镜').waitFor()
    assert.equal(await art.getByLabel('当前分镜').inputValue(), shots[1])
    // Upload a disposable reference using the browser, no image provider.
    const cfg = (await (await fetch(url + '/state?space=' + first)).json()).config
    const still = spawnSync(
      cfg.ffmpeg,
      [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'smptebars=size=320x180',
        '-frames:v',
        '1',
        '-c:v',
        'png',
        '-f',
        'image2pipe',
        'pipe:1',
      ],
      { windowsHide: true },
    )
    assert.equal(still.status, 0, still.stderr?.toString())
    await button('全片风格').click()
    await art.locator('.art-sources summary').click()
    await art
      .locator('.art-sources input[type=file]')
      .setInputFiles({ name: 'bars.png', mimeType: 'image/png', buffer: still.stdout })
    await art.locator('.art-samples [aria-pressed=true]').waitFor()
    const p = await api(first, 'get_project', { project })
    assert.equal(p.assets.length, 1)
    assert.equal(p.shots[1].refs.length, 0)
    assert.equal(p.art.style.name, '海港夜场')
    await api(first, 'edit_shot', {
      project,
      shot: shots[1],
      values: { mode: 'reference', binding: { first: p.assets[0].id, last: '', extras: [], voices: [] } },
    })
    const checks = await api(first, 'open_studio', {
      page: 'art',
      artTab: 'checks',
      project,
      shot: shots[1],
      show: false,
    })
    await page.goto(checks.url)
    await art.locator('.art-result .art-status.pending').waitFor()
    await art.locator('.art-manual summary').click()
    await art.getByLabel('本人复核依据').fill('测试图包含排列整齐的彩条。')
    await button('记录本人复核').click()
    await accept('记录复核')
    await art.locator('.art-result .art-status.pass').waitFor()
    assert.equal((await info()).shots[1].checks[0].review.actor, 'human')
    await noOverflow('.art-audit,.art-result,.art-picks')
    await art.locator('..').evaluate((el) => (el.scrollTop = 0))
    await capture('checks')
    await page.goto(entry(first, 'art'))
    await button('个人风格库').click()
    await button('移除 海港夜场 · 暖调').click()
    await accept('移除')
    await art.getByText('还没有个人风格').waitFor()
    assert.equal((await info()).style.name, '海港夜场')
    assert.equal((await api(second, 'get_art_direction', { project: b.project })).style.name, '海港夜场')
    assert.deepEqual(errors, [])
    console.log(
      'Art UI: presets, validation, shot staging, isolated snapshots, collection CRUD, modes, options, reload, offline search and compact layout passed.',
    )
  },
)
