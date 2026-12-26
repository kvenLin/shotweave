import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID as id } from 'node:crypto'
import { actionFixture } from './action-fixture.mjs'

async function fixture(t) {
  const api = await actionFixture(t)
  const lock = await api.reserveData(api.cfg.data)
  lock.commit()
  t.after(lock.cancel)
  const { project, shots } = await api.invoke('human', 'create_project', {
    title: '夜渡',
    shots: [{ title: '雨声' }, { title: '天光' }],
  })
  const p = api.findProject(project)
  const [s, other] = p.shots
  const root = api.dirOf(project)
  const put = (file, content = 'dummy') => {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content)
  }
  const files = (v) => [path.join(root, 'media', v + '.mp4'), path.join(root, 'thumb', v + '.jpg')]
  const add = (p, s) => {
    const uid = id()
    for (const file of files(uid)) put(file)
    api.addMedia(
      p,
      {
        id: uid,
        name: '片段',
        kind: 'video',
        duration: 4,
        review: 'approved',
        file: 'media/' + uid + '.mp4',
        thumbnail: 'thumb/' + uid + '.jpg',
      },
      s,
      false,
    )
    return uid
  }
  const ids = Array.from({ length: 6 }, () => add(p, s))
  api.choose(p, s, ids[2])
  s.trimIn = 0.25
  s.trimOut = 2.75
  s.review = 'approved'
  s.savedCuts = {
    [ids[0]]: { trimIn: 1, trimOut: 2, volume: 0.4 },
    [ids[1]]: { trimIn: 0, trimOut: 2, volume: 1 },
  }
  s.takeReviews = { [ids[0]]: { recommendation: 'trim' }, [ids[1]]: { recommendation: 'check' } }
  const job = { id: id(), shot: s.id, project, state: 'done', action: 'video', result: ids[1], recipe: {} }
  const cache = path.join(api.cfg.cache, 'jobs', job.id, 'clip.mp4')
  put(cache)
  api.jobs.push(job)
  api.save(path.join(api.home, 'jobs.json'), api.jobs)
  api.commit(p)
  const read = () => api.findProject(project)
  const args = (takes, overrides = {}) => ({
    project,
    revision: read().rev,
    storage: api.projectSummaries()[0].storage,
    shot: shots[0],
    takes,
    confirm: true,
    ...overrides,
  })
  const remove = (takes, overrides) => api.invoke('human', 'delete_takes', args(takes, overrides))
  return { api, p, s, other, ids, add, read, remove, files, args, job, cache, root }
}

test('Removing an unreferenced take also cleans its private AV tensor and leaves siblings intact', async (t) => {
  const {
    api,
    p,
    ids: [a, b],
    remove,
    root,
  } = await fixture(t)
  for (const key of [a, b]) {
    p.assets.find((x) => x.id === key).generation = { latent: { frames: 90 } }
    fs.writeFileSync(api.latentPath(p.id, key, true), 'data')
  }
  api.commit(p)
  await remove([b])
  assert(!fs.existsSync(path.join(root, 'latent', b + '.safetensors')))
  assert(fs.existsSync(api.latentPath(p.id, a)))
})

test('Only the human UI can explicitly remove versions belonging to this shot', async (t) => {
  const { api, p, s, ids, remove, files, args } = await fixture(t)
  const [a, b, current] = ids
  await assert.rejects(api.invoke('agent', 'delete_takes', args([b])), /不支持/)
  for (const extra of [
    { confirm: false },
    { confirm: undefined },
    { storage: id() },
    { revision: p.rev - 1 },
    { shot: p.shots[1].id },
  ]) {
    await assert.rejects(remove([b], extra))
  }
  for (const list of [[], [a, a], [a, id()], [current], [b, current]]) await assert.rejects(remove(list))
  await assert.rejects(remove([current], { clearCurrent: b }))
  assert.equal(s.take, current)
  assert.ok(files(b).every(fs.existsSync))
})

test('Deletion preserves selected cuts, approval, historical job and stable version numbers', async (t) => {
  const { api, p, s, ids, add, read, remove, files, cache, root } = await fixture(t)
  const [a, b, current, , , last] = ids
  const result = await remove([b, last])
  assert.deepEqual(result, { revision: p.rev + 1, removed: 2, keptMedia: 0, cleanupPending: [] })
  const next = read(),
    shot = next.shots[0]
  assert.deepEqual(
    shot.takes.map((v) => api.takeNumber(shot, v)),
    [5, 4, 3, 1],
  )
  assert.equal(shot.take, current)
  assert.equal(shot.review, 'approved')
  assert.deepEqual([shot.trimIn, shot.trimOut, shot.volume], [s.trimIn, s.trimOut, s.volume])
  assert.deepEqual(Object.keys(shot.savedCuts), [a])
  assert.deepEqual(Object.keys(shot.takeReviews), [a])
  assert(!next.assets.some((v) => [b, last].includes(v.id)))
  assert([...files(b), ...files(last), cache].every((f) => !fs.existsSync(f)))
  assert([...files(a), ...files(current)].every(fs.existsSync))
  assert.equal(api.jobs[0].resultRemoved, true)
  assert.equal(api.audit[0].action, '删除分镜视频版本')
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'project.json'))), next)
  const newer = add(next, shot)
  assert.equal(api.takeNumber(shot, newer), 7)
  api.choose(next, shot, a)
  assert.equal(shot.trimIn, 1)
  assert.equal(shot.volume, 0.4)
})

test('Explicitly clearing the active take leaves an empty cut without auto-selecting another', async (t) => {
  const { api, read, ids, remove, add } = await fixture(t)
  await remove([ids[2]], { clearCurrent: ids[2] })
  const shot = read().shots[0]
  assert.equal(shot.take, '')
  assert.equal(shot.review, 'pending')
  assert.deepEqual([shot.trimIn, shot.trimOut], [0, 0])
  assert.equal(shot.takes.length, 5)
  await remove(shot.takes)
  const p = read(),
    s = p.shots[0]
  assert.equal(s.takes.length, 0)
  assert.equal(p.assets.length, 0)
  assert.equal(api.takeNumber(s, add(p, s)), 7)
})

test('Other shots, references, exported covers and transitive parents keep their media', async (t) => {
  const { api, p, ids, other, read, remove, files } = await fixture(t)
  const [a, b, c, d, e, f] = ids
  other.takes = [a]
  other.binding = { first: '', last: '', extras: [b], voices: [] }
  p.assets.find((v) => v.id === c).parent = d
  p.assets.find((v) => v.id === d).generation = { references: [{ asset: e }] }
  p.exports.push({ id: id(), cover: f })
  api.commit(p)
  const result = await remove([a, b, d, e, f])
  assert.equal(result.keptMedia, 5)
  assert.deepEqual(read().shots[0].takes, [c])
  assert.deepEqual(read().shots[1].takes, [a])
  assert.equal(read().assets.length, 6)
  assert(ids.flatMap(files).every(fs.existsSync))
})

test('In-flight work and unsafe paths block the whole request. Failed writes restore all staged files', async (t) => {
  const { api, p, s, other, ids, remove, read, files, cache, job } = await fixture(t)
  const [a, b] = ids
  for (const active of [
    { shot: s.id },
    { action: 'export' },
    { shot: other.id, recipe: { refs: [{ asset: b }] } },
    { shot: other.id, recipe: { continuity: { take: a } } },
  ]) {
    api.jobs.push({ project: p.id, id: id(), state: 'queued', ...active })
    await assert.rejects(remove([a, b]), /排队/)
    api.jobs.pop()
  }
  const film = p.assets.find((v) => v.id === a)
  const original = film.file
  film.file = '../outside.mp4'
  api.commit(p)
  await assert.rejects(remove([a, b]), /路径/)
  film.file = original
  api.commit(p)
  const log = path.join(api.home, 'activity.json')
  fs.renameSync(log, log + '.bak')
  fs.mkdirSync(log)
  await assert.rejects(remove([a, b]), /未删除/)
  assert.deepEqual(read().shots[0].takes, s.takes)
  assert.equal(api.jobs[0], job)
  assert(!JSON.parse(fs.readFileSync(path.join(api.home, 'jobs.json')))[0].resultRemoved)
  assert([...files(a), ...files(b), cache].every(fs.existsSync))
})
