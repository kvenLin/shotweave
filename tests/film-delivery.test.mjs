import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { actionFixture } from './action-fixture.mjs'

function make(dir, name, image = false) {
  const file = path.join(dir, name)
  execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=navy:s=320x180:d=1',
      ...(image ? ['-frames:v', '1'] : ['-c:v', 'libx264']),
      file,
    ],
    { windowsHide: true },
  )
  return file
}
test('Agent delivers a real MP4 and separate Bilibili artwork, preserves user copy, approvals, and source', async (t) => {
  const a = await actionFixture(t)
  const ai = (name, args) => a.invoke('agent', name, args)
  const { project } = await ai('create_project', { title: '海边', shots: [{ title: '候船' }] })
  const p = await ai('get_project', { project })
  const source = make(p.inbox, '剪辑.mp4')
  make(p.inbox, '横版.png', true)
  make(p.inbox, '竖版.jpg', true)
  const args = { project, revision: p.rev, filename: '剪辑.mp4', label: '片尾精剪', note: '等待作者确认' }
  for (const name of ['../剪辑.mp4', source, 'test:bad.mp4', '横版.png'])
    await assert.rejects(ai('import_film', { ...args, filename: name }))
  await assert.rejects(ai('import_film', { ...args, final: true }))
  await assert.rejects(ai('import_film', { ...args, revision: p.rev - 1 }))
  const result = await ai('import_film', args)
  assert.equal(result.reused, false)
  assert.equal(result.importedBy, 'agent')
  assert.equal(result.width, 320)
  assert.equal(result.label, args.label)
  assert.equal(result.projectRevision, p.rev + 1)
  assert(!result.final)
  assert.notEqual(result.path, source)
  assert.deepEqual(fs.readFileSync(result.path), fs.readFileSync(source))
  const after = await ai('get_project', { project })
  assert.deepEqual(after.shots, p.shots)
  assert.deepEqual(after.blockers, p.blockers)
  const retry = await ai('import_film', { ...args, revision: after.rev })
  assert.equal(retry.reused, true)
  assert.equal(retry.id, result.id)
  assert.equal((await ai('list_films', { project })).length, 1)
  const ref = { project, film: result.id }
  const ui = (name, v = {}) => a.invoke('human', name, { ...ref, ...v })
  const draft = {
    ...a.newDraft({ projectTitle: '标题' }),
    title: '保留我的标题',
    overrides: { douyin: { body: '保留专属正文' } },
  }
  await ui('publish_save', { revision: 0, draft })
  const update = {
    ...ref,
    revision: after.rev,
    coverRevision: 1,
    covers: {
      shared: '横版.png',
      bilibili: '横版.png',
      bilibiliWide: '横版.png',
      douyin: '竖版.jpg',
      xiaohongshu: '竖版.jpg',
    },
  }
  await assert.rejects(ai('set_film_covers', { ...update, coverRevision: 0 }), /已更新/)
  await assert.rejects(
    ai('set_film_covers', { ...update, covers: { shared: '横版.png', douyin: '../竖版.jpg' } }),
  )
  await assert.rejects(ai('set_film_covers', { ...update, covers: { fake: '横版.png' } }))
  assert.equal((await ui('publish_state')).revision, 1)
  const applied = await ai('set_film_covers', update)
  const report = await ui('publish_state')
  assert.equal(report.revision, 2)
  assert.deepEqual(report.draft.overrides, draft.overrides)
  assert.equal(report.draft.title, draft.title)
  assert.equal(report.history.length, 0)
  assert.equal(new Set(Object.values(applied.covers)).size, 5)
  for (const [platform, id] of Object.entries(applied.covers)) {
    const file = path.join(a.dirOf(project), 'publication-covers', id + '.jpg')
    assert.equal(fs.readFileSync(file).readUInt16BE(), 0xffd8)
    if (platform === 'bilibiliWide') assert.equal(a.composePost(report.draft, 'bilibili').post.coverWide, id)
    else if (platform !== 'shared') assert.equal(a.composePost(report.draft, platform).post.cover, id)
    if (platform === 'bilibili' || platform === 'bilibiliWide') {
      const size = execFileSync(
        'ffprobe',
        ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=s=x:p=0', file],
        { windowsHide: true, encoding: 'utf8' },
      ).trim()
      assert.equal(size, platform === 'bilibili' ? '1440x1080' : '1920x1080')
      assert.notEqual(report.draft.covers[platform].original, id)
    }
  }
  const [v] = await ai('list_films', { project })
  assert.equal(v.coverRevision, applied.coverRevision)
  assert.deepEqual(v.covers, applied.covers)
  assert.equal(v.projectRevision, after.rev)
  const again = { ...update, coverRevision: 2, covers: { douyin: '横版.png' } }
  await assert.rejects(ai('set_film_covers', again), /单独设置/)
  assert.equal(fs.readdirSync(path.join(a.dirOf(project), 'publication-covers')).length, 7)
  const replacement = await ai('set_film_covers', { ...again, replace: true })
  assert.notEqual(replacement.covers.douyin, applied.covers.douyin)
  assert.equal(replacement.covers.bilibili, applied.covers.bilibili)
  assert.equal(replacement.covers.bilibiliWide, applied.covers.bilibiliWide)
  const wide = await ai('set_film_covers', {
    ...again,
    coverRevision: replacement.coverRevision,
    replace: true,
    covers: { bilibiliWide: '竖版.jpg' },
  })
  assert.notEqual(wide.covers.bilibiliWide, applied.covers.bilibiliWide)
  assert.equal(wide.covers.bilibili, applied.covers.bilibili)
  await assert.rejects(ai('publish_start', { ...ref, confirm: true }), /不支持/)
  const readonly = a.findProject(project)
  readonly.rights = ['read']
  for (const [op, body] of [
    ['import_film', args],
    ['set_film_covers', update],
  ])
    await assert.rejects(ai(op, body), /未授权/)
})
