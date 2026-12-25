import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { actionFixture } from './action-fixture.mjs'

async function setup(t, send = async () => {}) {
  const api = await actionFixture(t)
  const { project } = await api.invoke('agent', 'create_project', { title: '新作品' })
  const p = api.findProject(project),
    film = randomUUID(),
    name = 'test-import-' + film.slice(0, 8) + '.mp4',
    file = path.join(api.home, name)
  fs.writeFileSync(file, 'offline fixture')
  p.exports.push({ id: film, path: file, name, when: new Date().toISOString(), duration: 3, imported: true })
  api.commit(p)
  const driver = { browser: 'Chrome', status: () => ({ state: 'idle' }), send }
  const desk = new api.Publisher(driver),
    ref = { project, film }
  const call = (name, body = {}) => desk.invoke(name, { ...ref, ...body })
  const draft = {
    ...api.newDraft({ projectTitle: '新作品' }),
    body: '简介\n#保留',
    channels: ['bilibili', 'douyin', 'xiaohongshu'],
    tags: '#摄影、剧情 #摄影',
    overrides: { xiaohongshu: { title: '短标题' } },
  }
  const state = () => call('publish_state')
  const preview = async (d = draft) =>
    call('publish_preview', { revision: (await state()).revision, filmRevision: p.rev, draft: d })
  const start = (ticket) => call('publish_start', { ticket, confirm: true })
  const idle = async () => {
    for (let i = 0; i < 100 && desk.busy; i++) await delay(10)
    assert.equal(desk.busy, false)
  }
  return { api, desk, p, draft, driver, ref, call, state, preview, start, file, idle }
}
test('Preflight checks every effective cover, honors platform default and snapshots single-site retry', async (t) => {
  const delivered = []
  const { api, ref, call, draft, preview, start, idle, state } = await setup(t, async (run) => {
    delivered.push([run.post.channel, run.cover && path.basename(run.cover)])
    run.progress('attention', 'manual')
  })
  const upload = async () => {
    const b = Buffer.alloc(256)
    b.writeUInt16BE(0xffd8, 0)
    b.writeUInt16BE(0xffd9, 254)
    return (await call('publish_cover', { jpeg: b.toString('base64') })).cover
  }
  const shared = await upload(),
    personal = await upload()
  const configured = { ...draft, cover: shared, covers: { douyin: { id: personal }, xiaohongshu: null } }
  const first = await preview(configured)
  assert.deepEqual(
    first.plans.map((v) => v.post.cover),
    [shared, personal, undefined],
  )
  fs.appendFileSync(path.join(api.dirOf(ref.project), 'publication-covers', personal + '.jpg'), 'changed')
  await assert.rejects(start(first.ticket), /变化/)
  assert.equal((await state()).history.length, 0)
  await start((await preview(configured)).ticket)
  await idle()
  assert.deepEqual(delivered, [
    ['bilibili', shared + '.jpg'],
    ['douyin', personal + '.jpg'],
    ['xiaohongshu', undefined],
  ])
  const entry = (await state()).history[1]
  await call('publish_action', { id: entry.id, action: 'notSent', confirm: true })
  await start((await preview({ ...configured, channels: ['douyin'] })).ticket)
  await idle()
  assert.deepEqual(delivered.slice(3), [['douyin', personal + '.jpg']])
})
test('Both Bilibili images are bound to one approval and never leak to other sites', async (t) => {
  const calls = []
  const { api, ref, call, draft, preview, start, idle, state } = await setup(t, async (run) => {
    calls.push([
      run.post.channel,
      run.cover && path.basename(run.cover),
      run.coverWide && path.basename(run.coverWide),
    ])
    run.progress('attention', 'manual')
  })
  const b = Buffer.alloc(256)
  b.writeUInt16BE(0xffd8, 0)
  b.writeUInt16BE(0xffd9, 254)
  const upload = async () => (await call('publish_cover', { jpeg: b.toString('base64') })).cover
  const main = await upload(),
    wide = await upload()
  const art = {
    ...draft,
    channels: ['bilibili', 'douyin'],
    covers: { bilibili: { id: main }, bilibiliWide: { id: wide } },
  }
  const before = await preview(art)
  assert.deepEqual(
    before.plans.map((p) => [p.post.cover, p.post.coverWide]),
    [
      [main, wide],
      [undefined, undefined],
    ],
  )
  fs.appendFileSync(path.join(api.dirOf(ref.project), 'publication-covers', wide + '.jpg'), 'changed')
  await assert.rejects(start(before.ticket), /变化/)
  assert.equal(calls.length, 0)
  await start((await preview(art)).ticket)
  await idle()
  assert.deepEqual(calls, [
    ['bilibili', main + '.jpg', wide + '.jpg'],
    ['douyin', undefined, undefined],
  ])
  const stored = await state()
  assert.deepEqual(stored.draft.covers, art.covers)
  assert.equal(stored.history[0].post.coverWide, wide)
})
test('Publishing is UI-only, copy stays local, title limits never silently truncate, tags are deduplicated', async (t) => {
  const { api, p, ref, draft } = await setup(t)
  const before = JSON.stringify(p)
  for (const op of [
    'state',
    'cover',
    'draw_cover',
    'cancel_cover',
    'connect',
    'preview',
    'action',
    'start',
    'save',
  ]) {
    await assert.rejects(api.invoke('agent', 'publish_' + op, { ...ref }), /不支持/)
  }
  const call = (action, v) => api.invoke('human', action, { ...ref, ...v })
  await assert.rejects(
    call('publish_save', { revision: 0, draft: { ...draft, channels: ['douyin', 'douyin'] } }),
  )
  await assert.rejects(call('publish_save', { revision: 0, draft: { ...draft, path: 'private.mov' } }))
  await assert.rejects(
    call('publish_save', { revision: 0, draft: { ...draft, channels: ['http://example.test/'] } }),
  )
  await assert.rejects(call('publish_cover', { jpeg: 'not-an-image' }))
  assert.deepEqual(await call('publish_save', { revision: 0, draft }), { revision: 1 })
  await assert.rejects(call('publish_save', { revision: 0, draft }), /其他窗口/)
  const saved = await call('publish_state', {})
  assert.equal(saved.history.length, 0)
  assert.deepEqual(saved.draft, draft)
  assert.equal(JSON.stringify(p), before)
  const posts = draft.channels.map((c) => api.composePost(draft, c))
  assert.deepEqual(posts[0].post.tags, ['摄影', '剧情'])
  assert.equal(posts[0].post.body, '简介\n#保留\n本视频含 AI 生成内容。')
  assert.equal(posts[2].post.title, '短标题')
  assert.equal(posts[2].post.body, '简介\n#保留\n本视频含 AI 生成内容。\n#摄影 #剧情')
  const long = api.composePost({ ...draft, title: '片'.repeat(21), overrides: {} }, 'xiaohongshu')
  assert.match(long.errors[0], /超出 1/)
  assert.equal(long.post.title.length, 21)
})
test('A single confirmation fans out, holds uncertainty, avoids duplicates and can retry just one channel', async (t) => {
  const calls = []
  let active = 0,
    max = 0
  const { api, driver, desk, p, state, start, preview, idle, call, draft } = await setup(t, async (r) => {
    calls.push(r.post.channel)
    active++
    max = Math.max(active, max)
    await delay(25)
    active--
    if (r.post.channel === 'douyin') throw Error('private failure string')
    r.progress('uploading', 'in progress')
    r.progress('submitting', 'await receipt')
    if (r.post.channel === 'xiaohongshu') throw Error('connection reset')
    r.progress('submitted', 'website confirmation')
  })
  const before = JSON.stringify(p)
  const { ticket } = await preview()
  assert.equal(calls.length, 0)
  await assert.rejects(call('publish_start', { ticket, confirm: false }))
  await start(ticket)
  await assert.rejects(start(ticket))
  await assert.rejects(preview(), /已在处理/)
  await idle()
  const { history } = await state()
  assert.equal(max, 2)
  assert.equal(new Set(calls).size, 3)
  assert.deepEqual(
    history.map((x) => x.step),
    ['submitted', 'failed', 'unknown'],
  )
  assert(!JSON.stringify(history).includes('private failure'))
  assert.match(history[1].message, /核对创作页时中断/)
  assert.equal(desk.summary().length, 3)
  await assert.rejects(call('publish_action', { id: history[2].id, action: 'notSent' }))
  await assert.rejects(call('publish_action', { id: history[0].id, action: 'notSent', confirm: true }))
  await call('publish_action', { id: history[2].id, action: 'sent', confirm: true })
  await assert.rejects(preview({ ...draft, channels: ['xiaohongshu'] }))
  await start((await preview({ ...draft, channels: ['douyin'] })).ticket)
  await idle()
  assert.equal(calls.at(-1), 'douyin')
  assert.equal(calls.length, 4)
  assert.equal(new api.Publisher(driver).summary().find((x) => x.channel === 'xiaohongshu').step, 'manual')
  assert.equal(JSON.stringify(p), before)
})
test('A file replaced while the creator page opens has its own safe failure and never starts upload', async (t) => {
  let selected = false
  const { preview, start, state, draft, idle } = await setup(t, async (run) => {
    fs.appendFileSync(run.file, 'changed')
    run.verify()
    selected = true
  })
  await start((await preview({ ...draft, channels: ['bilibili'] })).ticket)
  await idle()
  const [task] = (await state()).history
  assert.equal(selected, false)
  assert.equal(task.step, 'failed')
  assert.match(task.message, /成片或封面已变化/)
  assert(!task.message.includes('.mp4'))
})
test('Draft changes, project mutations, file replacement, archiving and expired previews invalidate approval', async (t) => {
  let calls = 0
  const { preview, call, desk, api, state, start, p, file, draft } = await setup(t, async () => calls++)
  const first = await preview()
  const second = await preview()
  await assert.rejects(start(first.ticket))
  desk.permits.get(second.ticket).expires = 1
  await assert.rejects(start(second.ticket), /十分钟/)
  const third = await preview()
  fs.appendFileSync(file, 'new')
  await assert.rejects(start(third.ticket), /变化/)
  const fourth = await preview()
  api.commit(p)
  await assert.rejects(start(fourth.ticket), /变化/)
  const fifth = await preview()
  await call('publish_save', { revision: fifth.revision, draft })
  await assert.rejects(start(fifth.ticket))
  p.exports[0].archived = true
  await assert.rejects(preview(), /归档/)
  assert.equal((await state()).history.length, 0)
  assert.equal(calls, 0)
})
test('Cancel while queued or uploading, never replay an uncertain job after restart', async (t) => {
  const calls = []
  const { api, driver, ref, call, preview, start, state, idle } = await setup(t, async (r) => {
    calls.push(r.id)
    r.progress('uploading', '选择文件')
    await delay(6000, null, { signal: r.signal })
  })
  await start((await preview()).ticket)
  for (let n = 0; n < 50 && calls.length < 2; n++) await delay(10)
  const before = await state()
  for (const t of before.history.slice().reverse())
    await call('publish_action', { id: t.id, action: 'cancel' })
  await idle()
  const after = await state()
  assert.equal(after.history.length, 3)
  assert.deepEqual(
    after.history.map((t) => t.step),
    ['attention', 'attention', 'cancelled'],
  )
  assert.equal(calls.length, 2)
  const journal = path.join(api.dirOf(ref.project), 'publications.json')
  const book = JSON.parse(fs.readFileSync(journal))
  ;['submitting', 'filling', 'queued'].forEach((s, i) => (book.history[i].step = s))
  fs.writeFileSync(journal, JSON.stringify(book))
  const restored = new api.Publisher(driver)
  const done = await restored.invoke('publish_state', ref)
  assert.deepEqual(
    done.history.map((t) => t.step),
    ['unknown', 'attention', 'cancelled'],
  )
  assert.equal(calls.length, 2)
})
