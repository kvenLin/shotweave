import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { actionFixture } from './action-fixture.mjs'

async function scene(t) {
  const api = await actionFixture(t, { agent: true })
  api.coverImages.direct = async () => {
    throw Error('Unexpected visual review')
  }
  api.coverImages.review = async () => {
    throw Error('Unexpected verification')
  }
  const worker = api.imageWorker
  // Prevent real calls even if a test fails before setting up its renderer.
  worker.render = async () => {
    throw Error('Unexpected render')
  }
  const { project } = await api.invoke('agent', 'create_project', { title: '不会发送的片名' })
  const p = api.findProject(project),
    film = randomUUID()
  const name = 'sample-import-' + film.slice(0, 8) + '.mp4',
    file = path.join(api.home, name)
  fs.writeFileSync(file, 'offline movie')
  p.exports.push({ id: film, path: file, name, when: new Date().toISOString(), duration: 3, imported: true })
  p.rights = ['read', 'generate_image']
  api.commit(p)
  const call = (name, body = {}) => api.invoke('human', 'publish_' + name, { project, film, ...body })
  const draw = {
    project,
    film,
    filmRevision: p.rev,
    batch: randomUUID(),
    channels: ['bilibili', 'douyin'],
    prompt: '远处的灯塔',
    headline: '',
    confirm: true,
  }
  const start = (opts = {}) => call('draw_cover', { ...draw, ...opts })
  const state = () => call('state')
  const cancel = (task) => call('cancel_cover', { task })
  const store = path.join(api.dirOf(project), 'cover-images.json')
  return { api, worker, p, draw, file, store, start, cancel, state }
}

test('Cover generation needs a deliberate UI command, correct revision, valid input and current authorization', async (t) => {
  const { api, p, draw, worker, start, store } = await scene(t)
  await assert.rejects(api.invoke('agent', 'publish_draw_cover', draw), /不支持/)
  for (const opts of [
    { confirm: false },
    { watchFilm: true, reference: randomUUID() },
    { useCast: true },
    { revise: randomUUID(), channels: ['bilibili'] },
    { revise: randomUUID(), watchFilm: true, channels: ['bilibili'] },
    { channels: [] },
    { channels: ['douyin', 'douyin'] },
    { channels: ['unknown'] },
    { prompt: '   ' },
    { headline: 'a\nb' },
    { filmRevision: 0 },
    { reference: randomUUID() },
    { film: randomUUID() },
    { path: 'sample.jpg' },
  ])
    await assert.rejects(start(opts))
  for (const rights of [['read'], ['generate_image'], ['read', 'generate_video']]) {
    p.rights = rights
    await assert.rejects(start(), /未授权/)
  }
  assert(!worker.busy)
  assert(!fs.existsSync(store))
})

test('Generate covers serially and cancel both running and queued work without mutating a draft or a project', async (t) => {
  const { worker, p, start, cancel, state } = await scene(t)
  const snapshot = JSON.stringify(p)
  let calls = 0,
    signal,
    finish
  worker.render = async (brief, abort) => {
    calls++
    signal = abort
    assert.deepEqual(brief.refs, [])
    assert(!brief.prompt.includes(p.title))
    assert(brief.prompt.includes('无字封面') && brief.prompt.includes('远处的灯塔'))
    return new Promise((resolve) => {
      finish = resolve
    })
  }
  await start()
  assert(worker.busy)
  await assert.rejects(start(), /已受理/)
  await assert.rejects(start({ batch: randomUUID() }), /排队/)
  const [live, next] = (await state()).designs
  assert.equal(live.state, 'generating')
  assert.equal(next.state, 'queued')
  await cancel(next.id)
  await cancel(live.id)
  assert(signal.aborted)
  finish({ prompt: 'late' })
  await worker.tail
  const report = await state()
  assert.equal(calls, 1)
  assert(report.designs.every((v) => v.state === 'cancelled' && !v.choice))
  assert(!worker.busy)
  assert(!report.draft)
  assert.deepEqual(report.history, [])
  assert.equal(JSON.stringify(p), snapshot)
})

test('A replaced movie or revoked permissions discard pending ImageGen output', async (t) => {
  const { worker, p, file, start, state } = await scene(t)
  let resolve, signal
  worker.render = (_, abort) =>
    new Promise((done) => {
      resolve = done
      signal = abort
    })
  await start({ channels: ['douyin'] })
  fs.appendFileSync(file, 'changed')
  resolve({})
  await worker.tail
  let item = (await state()).designs[0]
  assert.equal(item.state, 'failed')
  assert.match(item.message, /变化/)
  await start({ batch: randomUUID(), channels: ['bilibili'] })
  p.rights = ['read', 'generate_video']
  worker.recheck()
  assert(signal.aborted)
  resolve({})
  await worker.tail
  item = (await state()).designs[0]
  assert.equal(item.state, 'failed')
  assert.match(item.message, /授权/)
  assert(!item.choice)
})

test('The cover shortcut cannot interrupt existing ImageGen work in another project', async (t) => {
  const { api, worker, draw, start } = await scene(t)
  const other = await api.invoke('agent', 'create_project', { title: '第二项目' })
  const select = (project) => api.invoke('human', 'switch_project', { project, fromCover: true })
  await select(draw.project)
  let signal
  const gate = Promise.withResolvers()
  worker.render = (_, controller) => {
    signal = controller
    return gate.promise
  }
  await start({ channels: ['bilibili'] })
  await assert.rejects(select(other.project), /正在生图/)
  assert.equal(signal.aborted, false)
  gate.reject(Error('模拟结束'))
  await worker.tail
  await select(other.project)
  await assert.rejects(start({ batch: randomUUID() }), /当前项目/)
})

test('Review filters unusable frames and spans the timeline', async (t) => {
  const { api } = await scene(t)
  const raw = Buffer.alloc(64 * 36 * 80, 91)
  raw.fill(0, 0, 64 * 36 * 6)
  raw.fill(255, 64 * 36 * 77)
  const points = api.moments(raw, 4, 20)
  assert(points.length >= 8 && points.length <= 18)
  assert(points[0] >= 1.5 && points.at(-1) > 17 && points.at(-1) < 19.25)
  assert(api.neighbors([0, 2], 2).every((v) => v >= 0 && v < 2))
})

test('Overview separates new concepts, visual references, exact frames and unavailable requests', async (t) => {
  const { api } = await scene(t)
  const creative = {
    layout: 'design',
    textOnlyQuote: '海浪折成一封信',
    subjects: [],
    concept: '让海浪折成一封信',
    composition: '海报没有人物，浪花像信纸',
    reason: '融入海岸和离别主题',
    headline: '',
  }
  const single = { summary: '在海边告别', designs: { bilibili: creative }, seek: -1 }
  const rows = [{ at: 0.5 }, { at: 2 }]
  const read = (v) => api.readOverview(v, Object.keys(v.designs), rows, 3, '让海浪折成一封信')
  assert.deepEqual(read(single).anchors, [])
  assert.throws(() => api.readOverview(single, ['bilibili'], rows, 3, '做吸睛的双人封面'), /参考图/)
  const broad = '根据视频内容生成适合的爆款引流封面'
  assert.throws(
    () =>
      api.readOverview(
        { ...single, designs: { bilibili: { ...creative, textOnlyQuote: broad } } },
        ['bilibili'],
        rows,
        3,
        broad,
      ),
    /参考图/,
  )
  const design = { ...creative, textOnlyQuote: '' }
  const input = {
    ...single,
    designs: {
      ...single.designs,
      douyin: { ...design, subjects: [{ name: '女子', anchor: 2 }] },
      xiaohongshu: { ...design, layout: 'frame', subjects: [{ name: '撑伞的瞬间', anchor: 0 }] },
    },
  }
  assert.throws(() => read(input))
  const mixed = read({ ...input, seek: 1 })
  assert.deepEqual(mixed.anchors, [2, 1])
  assert.deepEqual(mixed.detail, ['douyin', 'xiaohongshu'])
  const exact = (frame) =>
    api.readPlans(
      {
        douyin: { headline: '', reason: '未找到', links: [], composition: '' },
        xiaohongshu: {
          headline: '',
          reason: '取原图',
          composition: '改构图',
          links: [{ frame, portrait: 0, purpose: '原瞬间' }],
        },
      },
      mixed,
      [{ at: 1 }, { at: 1.2 }],
      2,
      [],
    )
  assert.equal(exact(3)[1].selected[0].at, 1)
  assert.throws(() => exact(4), /指定时刻/)
  assert.throws(() => read({ ...input, seek: 3 }))
  for (const invalid of [
    { layout: 'unknown' },
    { composition: '' },
    { path: '/host' },
    { concept: '' },
    { textOnlyQuote: '' },
    { subjects: [{ name: '人', anchor: 99 }], textOnlyQuote: '' },
  ])
    assert.throws(() => read({ ...single, designs: { bilibili: { ...creative, ...invalid } } }))
  assert.throws(() => read({ ...single, summary: ' ' }))
  assert.throws(() => read({ ...single, picks: [100] }))
  assert.deepEqual(
    read({ ...single, designs: { bilibili: { ...creative, layout: 'unavailable', composition: '' } } })
      .detail,
    [],
  )
})

test('Each subject must be grounded separately and a matching portrait can only supplement its own frame', async (t) => {
  const { api } = await scene(t)
  const overview = api.readOverview(
    {
      summary: '两人先后出场',
      seek: -1,
      designs: {
        bilibili: {
          layout: 'design',
          textOnlyQuote: '',
          headline: '',
          composition: '两人并肩',
          concept: '相逢',
          reason: '表情形成反差',
          subjects: [
            { name: '左侧的甲', anchor: 2 },
            { name: '右侧的乙', anchor: 1 },
          ],
        },
      },
    },
    ['bilibili'],
    [{ at: 2 }, { at: 8 }],
    10,
    '给我一张吸引人的封面',
  )
  const read = (links) =>
    api.readPlans(
      { bilibili: { links, composition: '并肩', reason: '特写清楚', headline: '' } },
      overview,
      [{ at: 2 }, { at: 8.32 }],
      2,
      [{ id: 5, at: [2], role: '乙' }],
    )[0].selected
  const a = { frame: 4, portrait: 0, purpose: '保留眉眼' },
    b = { frame: 3, portrait: 5, purpose: '保留发型' }
  const valid = read([a, b])
  assert.deepEqual(
    valid.map((v) => v.at),
    [8.32, 2],
  )
  assert.equal(valid[1].portrait.role, '乙')
  assert.match(valid[0].role, /左侧的甲/)
  for (const bad of [
    [a],
    [b, a],
    [{ ...a, portrait: 5 }, b],
    [a, { ...b, portrait: 99 }],
    [a, { ...b, path: 'stray.png' }],
    [a, { ...b, frame: 0 }],
  ]) {
    assert.throws(() => read(bad))
  }
  assert.deepEqual(read([]), [])
})

test('Portrait matching only uses confirmed, bound cast in the exact edit and respects cut boundaries', async (t) => {
  const { api, p, draw } = await scene(t)
  const f = p.exports[0]
  Object.assign(f, { imported: false, revision: p.rev - 1, cover: 'one', count: 2 })
  p.shots = [
    { roles: ['甲'], take: 'one', refs: ['a'], trimIn: 0.5, trimOut: 1.5 },
    { roles: ['乙·蓝衣'], take: 'two', refs: ['b'], trimIn: 0, trimOut: 2 },
  ]
  p.assets = [
    { kind: 'image', id: 'a' },
    { kind: 'image', id: 'b' },
  ]
  p.cast = [
    { role: '甲', portrait: 'a', portraitConfirmed: true },
    { role: '乙·蓝衣', portrait: 'b' },
    { role: '乙', portrait: 'b', portraitConfirmed: true },
  ]
  const cast = () => api.coverCast(p, draw.film)
  assert.equal(cast()(0.99).portraits[0].id, 'a')
  assert.deepEqual(cast()(1).portraits, [])
  assert.equal(cast()(3), undefined)
  p.assets[0].archived = true
  assert.deepEqual(cast()(0).portraits, [])
  p.assets[0].archived = false
  p.shots[0].binding = { extras: ['b'] }
  assert.deepEqual(cast()(0).portraits, [])
  f.imported = true
  assert.equal(cast(), undefined)
  f.imported = false
  p.rev++
  assert.equal(cast(), undefined)
})

test('Close matching records actual input order and a failed visual check preserves the candidate without generating again', async (t) => {
  const { api, p, draw, start, state, worker } = await scene(t)
  const jpeg = execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=teal:s=128x128',
      '-frames:v',
      '1',
      '-c:v',
      'mjpeg',
      '-f',
      'image2pipe',
      'pipe:1',
    ],
    { windowsHide: true },
  )
  Object.assign(p.exports[0], { imported: false, revision: p.rev - 1, cover: 'one', count: 1 })
  p.shots = [{ roles: ['乙'], take: 'one', refs: ['b'], trimIn: 0, trimOut: 3 }]
  p.assets = [{ kind: 'image', id: 'b' }]
  p.cast = [{ role: '乙', portrait: 'b', portraitConfirmed: true }]
  const before = JSON.stringify(p)
  const plan = {
    mode: 'reference',
    summary: '两人',
    concept: '重逢',
    reason: '两人同框',
    reviewed: 8,
    headline: '',
    composition: '并肩向前',
    frames: [
      { at: 0, role: '甲，左侧', jpeg },
      { at: 2, role: '乙，右侧', jpeg, portrait: { role: '乙', jpeg } },
      { at: 2, role: '背景的灯', jpeg },
    ],
  }
  api.coverImages.direct = async () => new Map([['bilibili', plan]])
  const calls = [],
    reviews = []
  worker.render = async (data) => {
    calls.push(data)
    return { dataUrl: 'data:image/jpeg;base64,' + jpeg.toString('base64'), prompt: '实际回传要求' }
  }
  api.coverImages.review = async (item, refs, choice) => {
    reviews.push({ refs, choice })
    throw Error('模拟视觉检查离线')
  }
  await start({ watchFilm: true, useCast: true, channels: ['bilibili'] })
  await worker.tail
  const report = await state(),
    item = report.designs[0]
  assert.equal(item.state, 'ready', item.message)
  assert.equal(calls.length, 1)
  assert.equal(reviews.length, 1)
  assert.equal(item.review.status, 'uncertain')
  assert.equal(item.revisedPrompt, '实际回传要求')
  assert.equal(path.basename(reviews[0].choice), item.choice.id + '.jpg')
  assert.deepEqual(
    reviews[0].refs,
    calls[0].refs.map((v) => v.path),
  )
  assert.deepEqual(
    item.inputs.map((r) => r.at ?? r.portrait),
    [0, 2, '乙'],
  )
  assert.deepEqual(
    calls[0].refs.map((r) => r.role),
    item.inputs.map((r) => r.role),
  )
  assert.match(item.sent, /图 1 .*甲.*\n图 2 .*乙.*背景的灯.*\n图 3 .*定妆照/)
  assert.equal(report.draft, undefined)
  assert.equal(JSON.stringify(p), before)
  const gate = Promise.withResolvers(),
    entered = Promise.withResolvers()
  api.coverImages.review = async () => {
    entered.resolve()
    return gate.promise
  }
  await start({
    batch: randomUUID(),
    channels: ['bilibili'],
    revise: item.id,
    prompt: '保留原脸，增加头顶留白',
  })
  await Promise.race([entered.promise, worker.tail])
  const edit = (await state()).designs[0]
  assert.equal(edit.state, 'reviewing')
  assert.deepEqual(
    edit.inputs.map((v) => v.id),
    [item.choice.id, ...item.inputs.map((v) => v.id)],
  )
  assert.deepEqual(
    calls[1].refs.map((v) => v.source),
    [true, false, false, false],
  )
  await api.invoke('human', 'publish_cancel_cover', { project: draw.project, film: draw.film, task: edit.id })
  gate.resolve({ status: 'match', summary: '已优化', correction: '' })
  await worker.tail
  assert.equal((await state()).designs[0].state, 'cancelled')
  assert.equal((await state()).designs[0].review, undefined)
  assert.equal((await state()).designs[0].choice, undefined)
  assert.equal(calls.length, 2)
})

test('Design history is short, film-scoped and includes legacy timestamp-only proposals without prior prompts', async (t) => {
  const { api } = await scene(t)
  const ready = {
    film: 'a',
    state: 'ready',
    channel: 'bilibili',
    prompt: 'private',
    sent: 'private',
    selection: { frames: [{ at: 11, id: 'private' }], reason: 'private' },
  }
  const recent = api.recentIdeas(
    [
      { ...ready, film: 'b' },
      { ...ready, state: 'failed' },
      { ...ready, selection: undefined },
      ready,
      { ...ready, selection: { frames: [], concept: '银色海岸' } },
    ],
    'a',
  )
  assert.equal(recent.length, 2)
  assert.deepEqual(recent[0].seconds, [11])
  assert.equal(recent[1].concept, '银色海岸')
  assert(!JSON.stringify(recent).includes('private'))
  assert.equal(api.recentIdeas(Array(12).fill(ready), 'a').length, 4)
})

test('Explicit platform requests are separated from quoted headlines and negative instructions', async (t) => {
  const { api } = await scene(t)
  for (const [text, want] of [
    ['给B站和小红书做两张，不要字', ['bilibili', 'xiaohongshu']],
    ['给抖音选一张，写上「我在B站的日子」', ['douyin']],
    ['三个平台都要，除了抖音', ['bilibili', 'xiaohongshu']],
    ['选女主回眸那一瞬间', []],
  ])
    assert.deepEqual(api.requestedFormats(text), want)
  for (const [text, want] of [
    ['给B站做封面', '4:3'],
    ['B站要 16：9 封面', '16:9'],
    ['做一张 4:3 的，不要16:9', '4:3'],
    ['写上「16:9」', '4:3'],
    ['原片是16:9，做B站的', '4:3'],
    ['B站和抖音，抖音要16:9', '4:3'],
  ])
    assert.equal(api.requestedBiliRatio(text), want)
  const base = { prompt: '海边', headline: '' }
  assert.match(api.coverPrompt(base, 'bilibili'), /4:3/)
  assert.match(api.coverPrompt({ ...base, revise: 'parent', biliRatio: '16:9' }, 'bilibili'), /16:9/)
  assert.match(api.coverPrompt({ ...base, biliRatio: '16:9' }, 'douyin'), /3:4/)
})
test('One visual review per batch, explicit no-match stops only its own render, trusted references are local', async (t) => {
  const { api, worker, start, state, draw } = await scene(t)
  let passes = 0,
    calls = 0
  const image = Buffer.from([255, 216, 255, 1, 2, 3, 255, 217])
  api.coverImages.direct = async (file, brief, signal, check) => {
    check()
    passes++
    return new Map([
      ['bilibili', { mode: 'unavailable', reason: '未找到指定角色' }],
      [
        'douyin',
        {
          frames: [{ at: 1.5, jpeg: image }],
          mode: 'reference',
          summary: '海边的一次回眸',
          concept: '借人物的神情重新构图',
          reason: '特写清楚',
          composition: '突出眼神',
          headline: '海风来信',
          reviewed: 7,
        },
      ],
    ])
  }
  worker.render = async (plan) => {
    calls++
    assert.equal(plan.refs.length, 1)
    assert.equal(plan.refs[0].source, false)
    assert.match(plan.prompt, /重新设计姿势/)
    assert.equal(path.dirname(plan.refs[0].path), path.join(api.dirOf(draw.project), 'publication-covers'))
    assert.deepEqual(fs.readFileSync(plan.refs[0].path), image)
    assert(plan.prompt.includes('突出眼神') && plan.prompt.includes('海风来信'))
    throw Error('测试主动停止')
  }
  await start({ watchFilm: true })
  await worker.tail
  const [first, second] = (await state()).designs
  assert.equal(passes, 1)
  assert.equal(calls, 1)
  assert.equal(first.message, '未找到指定角色')
  assert.equal(second.message, '测试主动停止')
  assert.equal(second.selection.frames[0].at, 1.5)
  assert(!worker.busy)
})

test('Original concepts reach ImageGen once without a still, while a missing required reference stays blocked', async (t) => {
  const { api, worker, start, state, p } = await scene(t)
  const old = JSON.stringify(p)
  const idea = {
    mode: 'create',
    frames: [],
    reason: '让色彩讲述离别',
    composition: '用灯塔倒影组成沙漏',
    concept: '将时间画成光',
    summary: '暮色下的海边',
    reviewed: 12,
    headline: '最后一班船',
  }
  api.coverImages.direct = async () =>
    new Map([
      ['bilibili', idea],
      ['douyin', { ...idea, mode: 'frame', reason: '指定画面未找到' }],
    ])
  const renders = []
  worker.render = async (plan) => {
    renders.push(plan)
    throw Error('模拟结束')
  }
  await start({ watchFilm: true, prompt: '给海岸短片做一张超现实海报' })
  await worker.tail
  assert.equal(renders.length, 1)
  const [render] = renders
  assert.deepEqual(render.refs, [])
  for (const expected of ['超现实海报', idea.summary, idea.composition, idea.headline])
    assert(render.prompt.includes(expected))
  assert.doesNotMatch(render.prompt, /第一张原片|以附图|原片选帧/)
  const [creative, unavailable] = (await state()).designs
  assert.equal(creative.selection.mode, 'create')
  assert.equal(creative.selection.concept, idea.concept)
  assert.deepEqual(creative.selection.frames, [])
  assert.equal(unavailable.message, '指定画面未找到')
  assert.equal(JSON.stringify(p), old)
})

test('Cancelling every destination stops the shared review; late reviews cannot reach ImageGen', async (t) => {
  const { api, worker, start, state, cancel } = await scene(t)
  const gate = Promise.withResolvers()
  let signal,
    calls = 0
  api.coverImages.direct = (_file, _brief, ctl) => {
    signal = ctl
    return gate.promise
  }
  worker.render = async () => {
    calls++
    throw Error('should not happen')
  }
  await start({ watchFilm: true })
  const [a, b] = (await state()).designs
  assert.equal(a.state, 'watching')
  await cancel(a.id)
  assert(!signal.aborted)
  await cancel(b.id)
  assert(signal.aborted)
  gate.resolve(new Map())
  await worker.tail
  assert.equal(calls, 0)
  assert((await state()).designs.every((item) => item.state === 'cancelled'))
})

test('A changed movie invalidates the review before any selected references are written', async (t) => {
  const { api, worker, start, state, file } = await scene(t)
  let calls = 0
  api.coverImages.direct = async () => {
    fs.appendFileSync(file, 'different movie')
    return new Map()
  }
  worker.render = async () => {
    calls++
    throw Error('should not happen')
  }
  await start({ watchFilm: true })
  await worker.tail
  assert.equal(calls, 0)
  assert(
    (await state()).designs.every(
      (item) => item.state === 'failed' && !item.selection && item.message.includes('变化'),
    ),
  )
})

test('Restart converts interrupted jobs to failures without spending another request', async (t) => {
  const { worker, draw, store, state, start } = await scene(t)
  fs.writeFileSync(
    store,
    JSON.stringify(
      ['watching', 'queued'].map((status, i) => ({
        id: randomUUID(),
        film: draw.film,
        channel: draw.channels[i],
        batch: draw.batch,
        state: status,
      })),
    ),
  )
  const report = await state()
  assert.equal(report.designs.length, 2)
  assert(report.designs.every((v) => v.state === 'failed' && v.message.includes('未自动重试')))
  assert.deepEqual(report.designs, JSON.parse(fs.readFileSync(store, 'utf8')))
  await assert.rejects(start(), /已受理/)
  assert(!worker.busy)
})
