import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID as id } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { request } from 'node:http'
import { setTimeout as wait } from 'node:timers/promises'

test('Workstation project management', { timeout: 45000 }, async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shotweave-projects-'))
  const file = (...parts) => path.join(home, ...parts)
  const write = (name, value) => {
    fs.mkdirSync(path.dirname(name), { recursive: true })
    fs.writeFileSync(name, JSON.stringify(value))
  }
  const load = (name) => JSON.parse(fs.readFileSync(file(name), 'utf8'))
  const a = id(),
    b = id(),
    stamp = new Date().toISOString()
  const film = (title, dir = 'exports') => {
    const uid = id(),
      name = title + '-import-' + uid.slice(0, 8) + '.mp4'
    const record = { id: uid, name, path: file(dir, name), duration: 1, when: stamp, imported: true }
    write(record.path, 'film')
    return record
  }
  const unique = film('own'),
    shared = film('shared'),
    outside = film('source', 'outside')
  const p = (project, exports = []) => ({
    id: project,
    title: '同名项目',
    ratio: '16:9',
    rev: 5,
    updated: stamp,
    shots: [],
    assets: [],
    exports,
    rights: ['read', 'write', 'generate'],
    scriptReview: 'approved',
    script: '',
    idea: '',
    look: '',
  })
  const dir = (project) => file('projects', project)
  for (const v of [p(a, [unique, shared, outside]), p(b, [shared]), p('global')]) {
    write(path.join(dir(v.id), 'project.json'), v)
    write(path.join(dir(v.id), 'inbox', 'input.txt'), v.id)
  }
  write(file('active.json'), a)
  write(file('config.json'), { paused: true })
  const completed = (project) => ({
    id: id(),
    project,
    state: 'done',
    action: 'video',
    title: '旧任务',
    recipe: { secret: true },
  })
  const old = completed(a),
    other = completed(b)
  write(file('jobs.json'), [other, ...Array.from({ length: 122 }, () => completed(b)), completed(''), old])
  const cache = (job) => file('cache', 'jobs', job.id, 'tela.log')
  for (const job of [old, other]) write(cache(job), job.project)
  write(file('linked-queue-' + a + '.json'), {})
  const entry = (project) => ({ project, at: stamp, action: '导入', detail: project, actor: 'human' })
  write(file('activity.json'), [entry('global'), ...Array.from({ length: 405 }, () => entry(b)), entry(a)])

  const child = spawn(process.execPath, [path.resolve('dist/main.cjs'), 'serve'], {
    env: {
      ...process.env,
      SHOTWEAVE_HOME: home,
      SHOTWEAVE_PORT: String(21000 + Math.floor(Math.random() * 36000)),
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill()
      await once(child, 'exit')
    }
    assert.equal(path.dirname(home), path.resolve(os.tmpdir()))
    assert.ok(path.basename(home).startsWith('shotweave-projects-'))
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 })
  })
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(() => {
      throw Error('server stopped')
    }),
  ])
  const { url, token } = load('bridge.json')
  const state = async () => (await fetch(url + '/state')).json()
  const post = async (name, args = {}, agent = false) => {
    const r = await fetch(url + (agent ? '/agent' : '/api'), {
      method: 'POST',
      headers: { 'X-ShotWeave': '1', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ name, args }),
    })
    const value = await r.json()
    if (!r.ok) throw Error(value.error)
    return value
  }
  const select = async (project) => {
    const { rev, storage, title } = (await state()).projects.find((s) => s.id === project)
    return { project, revision: rev, storage, confirmTitle: title }
  }

  await t.test(
    'The UI can read all retained activity beyond recent snapshots without switching projects',
    async () => {
      const initial = await state()
      assert.equal(initial.jobs.length, 120)
      assert.equal(initial.audit.length, 80)
      assert.equal(initial.projects.find((v) => v.id === b).jobCount, 123)
      const history = await post('project_history')
      assert.equal(history.jobs.length, 125)
      assert.equal(history.audit.length, 407)
      assert.ok(history.jobs.some((j) => !j.project))
      assert.ok(history.audit.some((e) => e.project === 'global'))
      const mine = await post('project_history', { project: a })
      assert.deepEqual(
        mine.jobs.map((j) => j.id),
        [old.id],
      )
      assert.ok(!('recipe' in mine.jobs[0]))
      assert.deepEqual(mine.audit, [entry(a)])
      await post('project_history', { project: b })
      assert.equal((await state()).project.id, a)
      for (const name of ['delete_project', 'rename_project', 'project_history'])
        await assert.rejects(post(name, await select(a), true), /不支持/)
    },
  )
  await t.test('Stale title, revision, storage and unsafe paths cannot target another project', async () => {
    const before = await select(a)
    await assert.rejects(post('delete_project', { ...before, project: 'global' }))
    await assert.rejects(post('delete_project', { ...before, project: '../exports' }))
    await assert.rejects(post('delete_project', { ...before, confirmTitle: '错误' }), /名称/)
    await assert.rejects(post('delete_project', { ...before, storage: id() }), /更新/)
    await post('rename_project', {
      project: a,
      revision: before.revision,
      storage: before.storage,
      title: '  新项目名  ',
    })
    await assert.rejects(post('delete_project', before), /更新/)
    assert.equal((await state()).project.title, '新项目名')
    assert.equal((await state()).project.scriptReview, 'approved')
    assert.equal((await post('project_history', { project: b })).audit.length, 405)
    const previous = await select(a)
    const copy = file('copy')
    fs.cpSync(file('projects'), copy, { recursive: true })
    await post('config', { data: copy })
    await assert.rejects(post('delete_project', previous), /更新/)
    await post('config', { data: file('projects') })
    assert.ok(fs.existsSync(path.join(copy, a, 'project.json')))
  })
  await t.test('Protect overlapping configured storage', async () => {
    await post('config', { exports: path.join(dir(a), 'inbox') })
    await assert.rejects(post('delete_project', await select(a)), /重叠/)
    await post('config', { exports: file('exports') })
  })
  await t.test('Reject redirected project folders and keep nested links isolated', async (ctx) => {
    const folder = dir(a)
    const parked = file('original')
    const target = await select(a)
    fs.renameSync(folder, parked)
    try {
      try {
        fs.symlinkSync(parked, folder, 'junction')
      } catch (e) {
        if (e.code === 'EPERM' || e.code === 'EACCES') return ctx.skip('Directory links unavailable')
        throw e
      }
      await assert.rejects(post('delete_project', target), /重定向/)
      assert.ok(fs.existsSync(path.join(parked, 'project.json')))
    } finally {
      if (fs.lstatSync(folder, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(folder)
      fs.renameSync(parked, folder)
    }
    fs.symlinkSync(dir('global'), path.join(folder, 'inbox', 'shared'), 'junction')
  })
  await t.test(
    'An unfinished upload reserves its project and failed index updates restore all originals',
    async () => {
      const input = await select(a)
      const req = request(url + '/upload?project=' + a + '&name=placeholder.png', {
        method: 'POST',
        headers: { 'X-ShotWeave': '1', 'Content-Length': 100 },
      })
      req.on('error', () => {})
      req.write('a')
      const uploading = () =>
        fs.existsSync(file('cache', 'uploads')) && fs.readdirSync(file('cache', 'uploads')).length > 0
      try {
        for (let i = 0; i < 100 && !uploading(); i++) await wait(15)
        assert.ok(uploading())
        await assert.rejects(post('delete_project', input), /上传/)
      } finally {
        req.destroy()
      }
      for (let i = 0; i < 100 && uploading(); i++) await wait(15)
      fs.renameSync(file('activity.json'), file('activity.backup'))
      fs.mkdirSync(file('activity.json'))
      await assert.rejects(post('delete_project', { ...input, deleteExports: true }), /未删除/)
      fs.rmdirSync(file('activity.json'))
      fs.renameSync(file('activity.backup'), file('activity.json'))
      assert.ok(!fs.readdirSync(home).some((name) => name.endsWith('.tmp')))
      assert.ok(fs.existsSync(cache(old)) && fs.existsSync(unique.path) && fs.existsSync(dir(a)))
      assert.equal(load('jobs.json').length, 125)
      assert.equal((await state()).project.id, a)
    },
  )
  await t.test('Queue positions stay global, pending work and claimed images block deletion', async () => {
    const create = async (title) => {
      const {
        project,
        shots: [shot],
      } = await post('create_project', {
        title,
        idea: '路灯亮起。',
        shots: [{ title: '街头', mode: 'text', english: 'A street light turns on.' }],
      })
      return { project, shot }
    }
    const first = await create('甲'),
      second = await create('乙')
    const tasks = []
    for (const ref of [first, second]) {
      const { prompt } = await post('inspect_prompt', ref)
      tasks.push(await post('generate_shot', { ...ref, kind: 'video', expectedPrompt: prompt }))
    }
    const { project } = second
    const history = () => post('project_history', { project })
    assert.equal((await history()).jobs[0].position, 2)
    await assert.rejects(post('delete_project', await select(project)), /任务进行中/)
    for (const { job } of tasks) await post('cancel_job', { job })
    const { task } = await post('request_image', { ...second, target: 'first', note: '灯下的街道' })
    await post('claim_image_task', { project, task, provider: 'codex_imagegen' })
    const image = (await history()).images[0]
    assert.equal(image.state, 'claimed')
    assert.ok(!('leaseHash' in image) && !('fingerprint' in image))
    await assert.rejects(post('delete_project', await select(project)), /任务进行中/)
    await post('manage_image_task', { project, task, action: 'cancel' })
    assert.equal((await history()).images[0].state, 'cancelled')
    await post('delete_project', await select(first.project))
    assert.equal((await state()).project.id, project)
    await post('delete_project', await select(project))
  })
  await t.test(
    'Opt-in removes only managed, exclusive exports and matching cache, jobs and logs',
    async () => {
      const removed = await post('delete_project', { ...(await select(a)), deleteExports: true })
      assert.deepEqual(removed, { active: b, deletedExports: 1, keptExports: 2, cleanupPending: [] })
      for (const f of [dir(a), unique.path, cache(old), file('linked-queue-' + a + '.json')])
        assert.ok(!fs.existsSync(f))
      for (const f of [dir(b), dir('global'), shared.path, outside.path, cache(other)])
        assert.ok(fs.existsSync(f))
      assert.equal(load('active.json'), b)
      for (const f of ['jobs.json', 'activity.json']) assert.ok(!load(f).some((v) => v.project === a))
      const { keptExports } = await post('delete_project', await select(b))
      assert.equal(keptExports, 1)
      assert.ok(fs.existsSync(shared.path))
      assert.equal(load('active.json'), '')
      assert.equal((await state()).project, null)
      assert.equal((await post('project_history')).jobs.length, 1)
    },
  )
})
