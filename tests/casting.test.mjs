import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

test('Casting, workspace consent and isolated reuse', { timeout: 50000 }, async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shotweave-casting-'))
  const shelf = path.join(home, 'projects/global')
  fs.mkdirSync(path.join(shelf, 'media'), { recursive: true })
  const assets = []
  function media(name, kind) {
    const id = randomUUID(),
      file = 'media/' + id + (kind === 'audio' ? '.wav' : '.png')
    fs.writeFileSync(
      path.join(shelf, file),
      kind === 'audio' ? Buffer.from('test') : fs.readFileSync('docs/preview.png'),
    )
    assets.push({ id, file, kind, name, review: 'pending', thumbnail: '', duration: 2, note: '' })
    return id
  }
  const portrait = media('portrait', 'image'),
    audio = media('line', 'audio'),
    other = media('photo', 'image')
  const cast = [
    {
      role: '沈月白',
      aliases: ['小月', '船长'],
      portrait,
      portraitConfirmed: true,
      audio,
      voiceConfirmed: true,
    },
    { role: '小舟', portrait: other, portraitConfirmed: true, audio: '' },
    { role: '掌柜', aliases: ['船长'], audio, portrait: other },
    { role: '月白', audio: '' },
  ]
  const file = path.join(shelf, 'project.json')
  fs.writeFileSync(
    file,
    JSON.stringify({
      id: 'global',
      title: '全局素材',
      assets,
      cast,
      shots: [],
      rev: 4,
      rights: [],
      exports: [],
    }),
  )
  const env = {
    ...process.env,
    SHOTWEAVE_HOME: home,
    SHOTWEAVE_PORT: String(30000 + Math.floor(Math.random() * 15000)),
  }
  let child, url, token
  async function start() {
    child = spawn(process.execPath, ['dist/main.cjs', 'serve'], {
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    await once(child.stdout, 'data')
    ;({ url, token } = JSON.parse(fs.readFileSync(path.join(home, 'bridge.json'))))
  }
  async function stop() {
    if (child && child.exitCode === null && !child.signalCode) {
      const done = once(child, 'exit')
      child.kill()
      await done
    }
  }
  t.after(async () => {
    await stop()
    await fs.promises.rm(home, { recursive: true, force: true, maxRetries: 5 })
  })
  async function send(route, name, args = {}) {
    const r = await fetch(url + '/' + route, {
      method: 'POST',
      headers: { 'X-ShotWeave': '1', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ name, args }),
    })
    const data = await r.json()
    if (!r.ok) throw Error(data.error)
    return data
  }
  const ai = (name, args) => send('agent', name, args)
  const ui = (name, args) => send('api', name, args)
  const access = (shareGlobalByDefault) => ui('config', { shareGlobalByDefault })
  const rights = ['read', 'write', 'generate_image', 'generate_video', 'export']
  await start()
  const original = await ai('create_project', { title: '旧项目', script: '小月：船到了。' })
  const ref = { project: original.project }
  await t.test('Off by default, persistent across restart, opt-out and restore', async () => {
    assert.equal(original.casting.globalAvailable, false)
    assert(!JSON.stringify(await ai('list_projects')).includes('沈月白'))
    await assert.rejects(ai('config', { shareGlobalByDefault: true }))
    await access(true)
    await stop()
    await start()
    const before = await ai('get_project', ref)
    for (const name of [
      'get_cast',
      'pending_work',
      'get_direction',
      'get_project',
      'list_projects',
      'open_studio',
    ]) {
      const r = await ai(name, name === 'list_projects' ? {} : name === 'open_studio' ? { show: false } : ref)
      assert.equal(r.casting.library.length, 4, name)
      assert.deepEqual(r.casting.reuse, ['小月'], name)
    }
    assert.deepEqual(await ai('get_project', ref), before)
    await ui('rights', { ...ref, rights, shareGlobal: false })
    assert.equal((await ai('get_cast', ref)).casting.library, undefined)
    await assert.rejects(ai('import_global', { ...ref, matchScript: true }), /授权/)
    await ui('rights', { ...ref, rights: ['read'], shareGlobal: null })
    assert.equal((await ai('get_cast', ref)).globalAvailable, true)
    await assert.rejects(ai('import_global', { ...ref, matchScript: true }), /授权/)
    await ui('rights', { ...ref, rights: [] })
    assert.equal((await ai('list_projects')).casting, undefined)
    assert.equal((await ai('open_studio', { show: false })).casting, undefined)
    await ui('rights', { ...ref, rights })
    await assert.rejects(ai('import_global', { ...ref, matchScript: true, libraryRevision: 3 }), /更新/)
    const result = await ai('import_global', { ...ref, matchScript: true, libraryRevision: 4 })
    assert.equal(result.imported.length, 2)
    const again = await ai('import_global', { ...ref, matchScript: true })
    assert.equal(result.revision, again.revision)
    assert.equal((await ai('get_project', ref)).assets.length, 2)
    assert.equal((await ai('search_global_assets', { ...ref, query: '小月' })).cast[0].role, '沈月白')
    await access(false)
    await assert.rejects(ai('search_global_assets', ref), /授权/)
    assert.equal((await ai('get_cast', ref)).characters[0].role, '小月')
    await access(true)
  })
  await t.test(
    'New projects use confirmed fields, preserve frames, match aliases and queue only gaps',
    async () => {
      const privateProject = await ai('create_project', { title: '沈月白', privateCast: true })
      assert.equal(privateProject.casting.globalAvailable, false)
      assert.equal(privateProject.matched, undefined)
      const created = await ai('create_project', {
        title: '归舟',
        shots: [
          { title: '渡口', description: '沈月白撑伞。', dialogue: '小月：靠岸。' },
          { title: '岸边', roles: ['小舟'], dialogue: '小舟：来了。' },
          { title: '店里', dialogue: '掌柜：慢走。' },
          { title: '背影', roles: ['路人'] },
          { title: '歧义', dialogue: '船长：走吧。' },
          { title: '原构图', roles: ['小舟'], mode: 'frames' },
        ],
      })
      const { project, shots, casting } = created
      assert.deepEqual(casting.missingPortraits, ['路人'])
      assert.deepEqual(casting.missingVoices, ['小舟'])
      assert.deepEqual(casting.needsReview, ['掌柜', '船长'])
      assert(!casting.roles.some((c) => c.role === '月白'))
      const p = await ai('get_project', { project })
      assert.equal(p.assets.length, 3)
      assert.equal(p.cast.length, 2)
      const role = p.cast.find((c) => c.role === '小月')
      assert.notEqual(role.portrait, portrait)
      assert.notEqual(role.audio, audio)
      assert.deepEqual(p.shots[0].refs, [role.portrait, role.audio])
      assert.deepEqual(p.shots[5].refs, [])
      assert.equal(p.shots[5].mode, 'frames')
      const args = { project, target: 'missing_portraits', note: '人物定妆' }
      const first = await ai('request_image', args)
      assert.deepEqual(
        first.tasks.map((v) => v.role),
        ['路人'],
      )
      assert.deepEqual((await ai('request_image', args)).tasks, [])
      assert.equal((await ai('pending_work', { project })).imageTasks.length, 1)
      await ai('edit_shot', { project, shot: shots[0], values: { dialogue: '小月：回来吧。' } })
      const after = await ai('import_global', { project, matchScript: true })
      assert.deepEqual(after.imported, [])
      assert.deepEqual((await ai('get_project', { project })).shots[0].refs, [role.portrait, role.audio])
      await ui('rights', { project, rights: ['read', 'write'] })
      await assert.rejects(ai('request_image', args), /授权/)
      assert.equal(JSON.parse(fs.readFileSync(file)).rev, 4)
    },
  )
  await t.test('Writing the script after project creation fills new shots without a new grant', async () => {
    const { project } = await ai('create_project', { title: '渡船' })
    const changed = await ai('edit_project', { project, script: '小月：船来了。' })
    assert.deepEqual(changed.casting.reuse, ['小月'])
    const r = await ui('compose_script', { project, revision: changed.revision })
    assert.equal(r.matched.imported.length, 2)
    assert.equal(r.matched.bound.length, 1)
    const p = await ai('get_project', { project })
    assert.deepEqual(p.shots[0].refs, [p.cast[0].portrait, p.cast[0].audio])
  })
  await t.test('Project decisions and missing media are never silently replaced', async () => {
    const { project } = await ai('create_project', {
      title: '旧港',
      shots: [{ title: '重逢', dialogue: '小舟：你好。' }],
    })
    const p = await ai('get_project', { project })
    const original = p.cast[0].portrait
    await ui('review', { project, asset: original, decision: 'changes' })
    const updated = await ai('import_global', { project, matchScript: true })
    assert.equal(updated.imported.length, 0)
    assert.equal(updated.casting.roles[0].portrait, 'review')
    fs.unlinkSync(path.join(shelf, assets.find((a) => a.id === portrait).file))
    const next = await ai('create_project', { title: '沈月白回家' })
    assert.equal(next.casting.roles[0].portrait, 'review')
    assert.equal(next.casting.roles[0].voice, 'project')
    assert.equal(next.matched.imported.length, 1)
  })
  await t.test('Single-speaker audition produces a pending voice, never a confirmation', async (t) => {
    const { config } = await (await fetch(url + '/state')).json()
    if (spawnSync(config.ffmpeg, ['-version'], { windowsHide: true }).status !== 0)
      return t.skip('FFmpeg required')
    const {
      project,
      inbox,
      shots: [shot],
    } = await ai('create_project', { title: '试声', shots: [{ title: '来客', dialogue: '来客：请坐。' }] })
    const filename = 'audition.mp4'
    const made = spawnSync(
      config.ffmpeg,
      [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=blue:s=64x64:d=2',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=2',
        '-c:v',
        'libx264',
        '-c:a',
        'aac',
        path.join(inbox, filename),
      ],
      { windowsHide: true },
    )
    assert.equal(made.status, 0, made.stderr?.toString())
    const { id: take } = await ai('attach_media', { project, shot, filename })
    const voiceFrom = { role: '来客', take, time: 0.1, seconds: 1.3 }
    await assert.rejects(ai('attach_media', { project, voiceFrom: { ...voiceFrom, role: '别人' } }), /单人/)
    const result = await ai('attach_media', { project, voiceFrom })
    assert.equal(result.confirmed, false)
    assert.equal((await ai('get_cast', { project })).characters[0].voice, null)
    assert.equal((await ai('get_project', { project })).cast[0].audio, result.asset)
    await assert.rejects(ai('attach_media', { project, voiceFrom }), /已有来源/)
    const r = await fetch(url + '/media/' + project + '/' + result.asset)
    assert.equal(Buffer.from(await r.arrayBuffer()).toString('ascii', 0, 4), 'RIFF')
  })
  await t.test('Switching data directories cannot transfer the opt-in', async () => {
    await ui('config', { data: path.join(home, 'elsewhere') })
    assert.equal((await ai('create_project', { title: '新目录' })).casting.globalAvailable, false)
  })
})
