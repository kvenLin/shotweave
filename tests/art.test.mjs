import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { actionFixture } from './action-fixture.mjs'

const A = '1'.repeat(32),
  B = '2'.repeat(32)
const client =
  (api, space = A) =>
  (name, args = {}, actor = 'agent') =>
    api.withWorkspace(space, () => api.invoke(actor, name, args, 'codex'))
const pass = { verdict: 'pass', issues: [], fix: '', evidence: '肩部和袖口边缘可辨，人物位置与要求相符。' }
const fix = {
  verdict: 'fix',
  issues: ['contact'],
  fix: '左手持麦，右手只接触袖口。',
  evidence: '右手指尖穿入话筒。',
}
const unclear = { verdict: 'uncertain', issues: [], evidence: '袖口被舞台遮挡。', fix: '放大原图核对手指。' }
const version = JSON.parse(fs.readFileSync('package.json', 'utf8')).version
async function create(t, mode = 'auto') {
  const a = await actionFixture(t, { agent: true, activeOnly: true, shareGlobalByDefault: true })
  const call = client(a)
  const { project, shots } = await call('create_project', {
    title: '剧场',
    idea: '幕布开启。',
    workflow: { mode },
    shots: [
      { title: '主唱', description: '主唱右手抓住袖口。', english: 'A singer on stage grasps the sleeve.' },
      { title: '观众席', english: 'Lights in the audience.' },
    ],
  })
  const p = () => a.findProject(project)
  const update = (name, args = {}, actor = 'human') =>
    call(name, { project, revision: p().rev, ...args }, actor)
  const configure = (args) => update('configure_art', args, 'agent')
  const art = () => call('get_art_direction', { project })
  const flow = () => call('get_workflow', { project })
  const shot = shots[0]
  a.imageWorker.render = async () => {
    throw Error('Unexpected drawing request')
  }
  a.artVision.ask = async () => {
    throw Error('Unexpected vision request')
  }
  const media = () => {
    const res = spawnSync(
      a.cfg.ffmpeg,
      [
        '-nostdin',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=teal:s=160x90',
        '-frames:v',
        '1',
        '-f',
        'image2pipe',
        '-c:v',
        'png',
        'pipe:1',
      ],
      { windowsHide: true },
    )
    if (res.error?.code === 'ENOENT') {
      t.skip('Requires FFmpeg and FFprobe')
      return
    }
    assert.equal(res.status, 0, res.stderr?.toString())
    return 'data:image/png;base64,' + res.stdout.toString('base64')
  }
  const draw = async (dataUrl, opts = { shot, target: 'first' }) => {
    const { task } = await call('request_image', { project, ...opts, note: '灯塔旁的舞台。' })
    const plan = await call('claim_image_task', { project, task })
    const ret = await call('complete_image_task', {
      project,
      task,
      lease: plan.lease,
      dataUrl,
      prompt: plan.prompt,
    })
    assert.equal(ret.artReview?.next, 'inspect_art')
    return ret.asset
  }
  const bind = (asset) =>
    call('edit_shot', {
      project,
      shot,
      values: { mode: 'reference', binding: { first: asset, last: '', extras: [], voices: [] } },
    })
  return { a, call, project, shots, shot, p, update, configure, art, flow, media, draw, bind }
}
test('Installed public guides are versioned, searchable, section-addressable and path independent', async (t) => {
  const a = await actionFixture(t, { agent: true })
  const call = client(a)
  const res = await call('list_docs')
  assert.equal(res.version, version)
  assert.deepEqual(
    res.docs.map((d) => d.id),
    ['guide', 'workflows', 'art-direction', 'quality', 'music', 'relyric', 'publishing'],
  )
  for (const doc of res.docs) {
    const body = fs.readFileSync('docs/' + doc.id + '.md', 'utf8').replaceAll('\r\n', '\n')
    let text = '',
      offset = 0
    do {
      const r = await call('read_doc', { id: doc.id, offset, limit: 720 })
      assert.equal(r.version, version)
      assert(r.nextOffset === null || r.nextOffset > offset)
      text += r.text
      offset = r.nextOffset
    } while (offset !== null)
    assert.equal(text, body)
    assert(doc.sections.length)
    for (const { section, heading } of doc.sections) {
      const result = await call('read_doc', { id: doc.id, section, limit: 128 })
      assert.equal(result.heading, heading)
      assert(body.includes(result.text))
    }
  }
  const first = (await call('search_docs', { query: '个人风格库', limit: 1 })).items[0]
  assert.equal(first.id, 'art-direction')
  assert.equal(first.heading, '个人风格库')
  assert.equal((await call('search_docs', { query: 'insPect_ART' })).items[0].id, 'art-direction')
  assert.equal((await call('search_docs', { query: 'no-such-keyword-927139' })).items.length, 0)
  for (const args of [
    { id: '../../.env' },
    { id: 'settings' },
    { id: 'guide', section: 0 },
    { id: 'guide', section: 99999 },
    { id: 'guide', offset: 1e7 },
    { id: 'guide', path: 'bad' },
  ])
    await assert.rejects(call('read_doc', args))
  await assert.rejects(call('search_docs', { query: '  ' }))
})
test('Personal styles require explicit local action, honor the library revision and preserve project snapshots', async (t) => {
  const { a, update, configure, art, project, p, call } = await create(t)
  const first = await art()
  assert.equal(first.style, undefined)
  assert.equal(first.library.length, 0)
  assert.equal(Object.keys(first.presets).length, 5)
  const style = { ...first.presets.live, name: '海港夜场' }
  for (const name of ['art_options', 'art_disable', 'art_analyze', 'art_manual', 'art_library', 'art_check'])
    await assert.rejects(update(name, {}, 'agent'), /不支持/)
  for (const change of [
    { video: '--style raw' },
    { palette: ['#111111'] },
    { color: '' },
    { privateFile: 'C:/Users/local' },
    { video: '中文' },
  ])
    await assert.rejects(configure({ style: { ...style, ...change } }))
  const save = (args) => update('art_library', { libraryRevision: a.shelf.rev, ...args })
  await save({ style })
  const result = await art()
  const uid = result.library[0].id
  await assert.rejects(save({ style: { ...style, name: '海港夜场 ' } }), /名称/)
  await assert.rejects(save({ style, replace: uid, libraryRevision: first.libraryRevision }))
  await assert.rejects(configure({ libraryStyle: uid, libraryRevision: first.libraryRevision }), /刷新/)
  await configure({ libraryStyle: uid, libraryRevision: result.libraryRevision })
  assert.deepEqual(p().art.style, style)
  assert.equal(p().art.autoCheck, false)
  await save({ replace: uid, style: { ...style, name: '另一版' } })
  assert.equal((await art()).library[0].style.name, '另一版')
  assert.deepEqual(p().art.style, style)
  const second = client(a, B)
  const hidden = await second('create_project', { title: '私有', privateCast: true })
  const restricted = await second('get_art_direction', { project: hidden.project })
  assert(!restricted.shared)
  assert.deepEqual(restricted.library, [])
  assert.equal(restricted.libraryRevision, undefined)
  await assert.rejects(
    second('configure_art', {
      project: hidden.project,
      revision: hidden.revision,
      libraryStyle: uid,
      libraryRevision: a.shelf.rev,
    }),
    /权限/,
  )
  await assert.rejects(
    second(
      'art_library',
      { project: hidden.project, revision: hidden.revision, libraryRevision: a.shelf.rev, style },
      'human',
    ),
    /权限/,
  )
  await assert.rejects(second('get_art_direction', { project }))
  assert.equal((await call('list_projects')).active, project)
  await save({ remove: uid })
  assert.deepEqual((await art()).library, [])
  assert.deepEqual(p().art.style, style)
  await update('art_disable')
  assert.equal((await art()).style, undefined)
})
test('Shot directions affect images and automatic H3 output only, with text checks independent of visual review', async (t) => {
  const { a, shot, project, call, p, art, configure } = await create(t)
  await assert.rejects(configure({ staging: { action: '握住袖口' }, shot }), /全片/)
  await assert.rejects(configure({ preset: 'film', shot }))
  assert.equal(p().art, undefined)
  await configure({ preset: 'live' })
  assert((await art()).shots[0].warnings.some((w) => w.includes('哪只手')))
  const staging = {
    focus: '看向信使',
    placement: '主唱在左，信使在右。',
    action: '左手持麦，右手捏住袖口。',
    light: '追光从左侧照入。',
    camera: '双人中景。',
    video: 'She holds the microphone in her left hand.',
  }
  await configure({ shot, staging })
  await configure({ shot, staging: { light: '侧台柔光。' } })
  assert.equal((await art()).shots[0].staging.action, staging.action)
  assert.equal((await art()).shots[0].warnings.length, 0)
  const guide = await call('get_direction', { project, shot, topics: ['visual-design', 'art-review'] })
  assert(guide.topics['visual-design'].includes('可见证据'))
  assert(guide.topics['art-review'].includes('接触'))
  assert(guide.shots[0].artDirection.brief.includes(staging.action))
  await configure({ shot, staging: { camera: '俯拍与仰拍，眼部特写，浅景深，远近都清晰' } })
  assert.equal((await art()).shots[0].warnings.length, 3)
  await configure({ shot, staging: { camera: staging.camera } })
  const img = a.picturePlan(p(), { shot, target: 'first', note: '优先保留话筒。' })
  for (const text of ['演唱会现场', staging.action, staging.placement, '侧台柔光', '优先保留话筒'])
    assert(img.prompt.includes(text))
  const automatic = await call('inspect_prompt', { project, shot })
  assert(automatic.prompt.includes(staging.video))
  assert(!img.prompt.includes(staging.video))
  assert(automatic.prompt.includes(p().art.style.video))
  const prompt = 'The singer takes a breath.'
  await call('edit_shot', { project, shot, values: { prompt } })
  assert.equal((await call('inspect_prompt', { project, shot })).prompt, prompt)
  assert((await art()).shots[0].warnings.some((w) => w.includes('手写')))
  await assert.rejects(configure({ shot, staging: { video: '--ar 9/16' } }))
})
for (const mode of ['collaborative', 'director', 'auto'])
  test('Mode ' + mode + ' composes art, shot and actual-pixel gates, including stale checks', async (t) => {
    const { a, project, shot, call, update, p, configure, art, flow, media, draw, bind } = await create(
      t,
      mode,
    )
    const data = media()
    if (!data) return
    assert(!(await flow()).items.some((i) => i.gate === 'art'))
    await configure({ preset: 'film' })
    let w = await flow()
    assert.equal(
      w.items.some((i) => i.gate === 'art'),
      mode !== 'auto',
    )
    const approve = async () => {
      const keys = (await flow()).items.filter((i) => i.state === 'pending').map((i) => i.key)
      if (keys.length) await update('review_workflow', { keys, decision: 'approved', note: '已核对' })
    }
    if (mode !== 'auto') {
      assert(a.workflowView(p()).waitFor('images'))
      await approve()
      assert(!a.workflowView(p()).waitFor('images'))
      await configure({ preset: 'east' })
      assert.match(a.workflowView(p()).waitFor('images'), /美术/)
      await approve()
    }
    const asset = await draw(data)
    await bind(asset)
    const target = { project, shot, asset }
    assert.equal((await art()).shots[0].checks[0].status, 'pending')
    assert.match((await flow()).artWait[shot], /等待看图/)
    assert.equal(
      (await flow()).items.some((r) => r.gate === 'frames'),
      mode === 'director',
    )
    await approve()
    assert.match(a.workflowView(p()).waitFor('video', shot), /美术检查/)
    const q = await update('generate_shot', { kind: 'video', shot }, 'agent')
    assert.match(q.reviewWait, /美术检查/)
    const receipt = await call('inspect_art', target)
    assert.equal(receipt.images.length, 1)
    assert.equal(Buffer.from(receipt.images[0], 'base64').toString('hex', 0, 2), 'ffd8')
    const record = (ticket, finding) => update('record_art_review', { shot, asset, ticket, finding }, 'agent')
    await assert.rejects(record(receipt.report.ticket, { ...pass, issues: ['blocking'] }))
    await record(receipt.report.ticket, fix)
    assert.equal(a.artEntry(p(), target).status, 'fix')
    await assert.rejects(record(receipt.report.ticket, pass), /重新 inspect_art/)
    await assert.rejects(update('art_manual', { shot, asset, evidence: pass.evidence }), /明确结论/)
    const receipt2 = await call('inspect_art', target)
    await record(receipt2.report.ticket, pass)
    assert.equal((await flow()).artWait[shot], undefined)
    assert.equal(a.jobs.find((j) => j.id === q.job)?.reviewWait, undefined)
    const previous = (await call('inspect_art', target)).report.ticket
    await configure({ shot, staging: { action: '右手改为平伸。' } })
    assert.equal(a.artEntry(p(), target).status, 'pending')
    await assert.rejects(record(previous, pass), /变化/)
    assert.match((await flow()).artWait[shot], /等待看图/)
  })

test('Actual JPEG inspection pairs confirmed identities with the target and binds receipts to the console and shot', async (t) => {
  const { a, p, project, shot, shots, call, configure, update, media, draw, art } = await create(t)
  const png = media()
  if (!png) return
  await configure({ preset: 'east' })
  await call('set_cast', { project, cast: [{ role: '主唱', audio: '' }] })
  const portrait = await draw(png, { role: '主唱', target: 'portrait' })
  await update('save_characters', {
    cast: [{ role: '主唱', portrait, audio: '', portraitConfirmed: true }],
    apply: true,
  })
  await call('edit_shot', { project, shot, values: { roles: ['主唱'] } })
  const asset = await draw(png)
  const seen = await call('inspect_art', { project, shot, asset })
  assert.equal(seen.images.length, 2)
  assert.deepEqual(seen.report.plan.references, [{ id: portrait, role: '主唱' }])
  const other = client(a, B)
  await other('switch_project', { project }, 'human')
  const record = { project, revision: p().rev, shot, asset, ticket: seen.report.ticket, finding: pass }
  await assert.rejects(other('record_art_review', record), /inspect_art/)
  await assert.rejects(call('record_art_review', { ...record, shot: shots[1] }), /变化/)
  await call('record_art_review', record)
  assert.equal(a.artEntry(p(), { shot, asset }).status, 'pass')
  assert.equal(a.artEntry(p(), { shot: shots[1], asset }).status, 'pending')
  const next = await call('inspect_art', { project, shot, asset })
  await configure({ preset: 'live' })
  await assert.rejects(
    update('record_art_review', { shot, asset, ticket: next.report.ticket, finding: pass }, 'agent'),
    /变化/,
  )
  const previous = await art()
  const { style, revision } = previous
  let count = 0
  a.artVision.ask = async (_signal, brief, images, schema) => {
    count++
    assert.match(brief.task, /提取/)
    assert.equal(images.length, 1)
    assert.equal(images[0].toString('hex', 0, 2), 'ffd8')
    assert(schema.properties.palette)
    assert(!JSON.stringify(brief).includes('主唱'))
    return previous.presets.film
  }
  await assert.rejects(update('art_analyze', { assets: [asset, asset] }))
  const result = await update('art_analyze', { assets: [asset] })
  assert.deepEqual(result.draft, previous.presets.film)
  assert.equal(p().rev, revision)
  assert.deepEqual(p().art.style, style)
  assert.equal(count, 1)
  a.artVision.ask = async () => ({ name: 'no palette' })
  await assert.rejects(update('art_analyze', { assets: [asset] }), /未返回完整/)
  a.artVision.ask = async (_signal, brief, images, schema) => {
    assert.equal(images.length, 2)
    assert(schema.properties.verdict)
    assert.equal(brief.plan.references[0].id, portrait)
    return unclear
  }
  const row = await update('art_check', { shot, asset })
  assert.equal(row.row.verdict, 'uncertain')
  await update('art_manual', { shot, asset, evidence: '已开原图看过手和袖口的接触点。' })
  assert.equal(a.artEntry(p(), { shot, asset }).review.actor, 'human')
  assert.equal(p().imageTasks.length, 2)
  assert.equal(a.imageWorker.busy, false)
})
const idle = async (a, p) => {
  for (let i = 0; i < 300; i++) {
    await wait(20)
    if (!a.imageWorker.busy && !p().imageTasks?.some((t) => t.scheduled)) return
  }
  throw Error('Unexpected image work remains')
}
test('Direct picture review is opt-in, limited, preserves originals and never invents a pass or retry on error', async (t) => {
  const { a, p, shot, configure, update, media, art } = await create(t)
  const dataUrl = media()
  if (!dataUrl) return
  await configure({ preset: 'live' })
  const calls = []
  let checks = 0
  a.imageWorker.render = async (plan) => {
    calls.push(plan)
    return { dataUrl, prompt: plan.prompt }
  }
  a.artVision.ask = async (_signal, brief, images) => {
    checks++
    assert.equal(brief.plan.shot.id, shot)
    assert.equal(images.length, 1)
    return fix
  }
  const start = async (note) => {
    const result = await update('start_imagegen', { shot, target: 'first', note })
    await idle(a, p)
    return result.task
  }
  await start('仅生成')
  assert.equal(checks, 0)
  assert.equal(calls.length, 1)
  await assert.rejects(update('art_options', { autoCheck: false, retries: 1 }))
  await assert.rejects(update('art_options', { autoCheck: true, retries: 3 }))
  await update('art_options', { autoCheck: true, retries: 2 })
  const root = await start('保留左侧追光')
  assert.equal(calls.length, 4, JSON.stringify(p().imageTasks.map((t) => [t.state, t.message])))
  assert.equal(checks, 3)
  const [last, middle, original] = p().imageTasks
  assert.equal(original.id, root)
  assert.equal(middle.repairOf, original.id)
  assert.equal(last.repairOf, middle.id)
  assert.equal(last.artRoot, root)
  assert.equal(last.artAttempt, 2)
  assert.equal(last.source, middle.result)
  assert.equal(middle.source, original.result)
  assert.equal(calls[3].refs[0].id, middle.result)
  assert(calls[3].prompt.includes(fix.fix))
  assert(calls[3].prompt.includes('保留左侧追光'))
  assert.equal(p().assets.length, 4)
  assert(!p().shots[0].refs.length)
  assert.equal((await art()).recent.length, 3)
  assert((await art()).recent.every((r) => r.verdict === 'fix'))
  for (const [i, output] of [unclear, { bad: true }, null, pass].entries()) {
    a.artVision.ask = async () => {
      if (!output) throw Error('offline')
      return output
    }
    await start('新图 ' + i)
    assert.equal(calls.length, 5 + i)
    assert.equal((await art()).candidates[0].status, output?.verdict || 'pending')
  }
  await update('art_options', { autoCheck: true, retries: 0 })
  a.artVision.ask = async () => fix
  await start('仅检查，禁用自动返工')
  assert.equal(calls.length, 9)
  assert.equal((await art()).candidates[0].status, 'fix')
})
test('A change of permission while Codex analyzes a frame keeps the original and blocks an additional edit', async (t) => {
  const { a, p, shot, configure, update, media, art } = await create(t)
  const dataUrl = media()
  if (!dataUrl) return
  await configure({ preset: 'film' })
  await update('art_options', { autoCheck: true, retries: 2 })
  let draws = 0,
    reached = false
  a.imageWorker.render = async (plan) => {
    draws++
    return { dataUrl, prompt: plan.prompt }
  }
  a.artVision.ask = async () => {
    reached = true
    await update('art_options', { autoCheck: false, retries: 0 })
    return fix
  }
  await update('start_imagegen', { shot, target: 'first', note: '检查撤销授权' })
  await idle(a, p)
  assert(reached)
  assert.equal(draws, 1)
  assert.equal(p().assets.length, 1)
  assert.equal((await art()).recent.length, 0)
  assert.equal(p().imageTasks[0].state, 'returned')
  assert.match(p().imageTasks[0].message, /未自动重画/)
})

test('The Codex vision bridge sends only the requested JPEG previews with read-only tools and a strict result schema', async (t) => {
  let listen,
    mode = 'analyze'
  const a = await actionFixture(
    t,
    { agent: true },
    {
      listen: (fn) => {
        listen = fn
      },
      vision: async (method, opts) => {
        if (method === 'account/read') return { account: { type: 'chatgpt' } }
        if (method === 'config/read')
          return { config: { mcp_servers: { other: {} }, features: { image_generation: true } } }
        if (method === 'thread/start') {
          assert.equal(opts.ephemeral, true)
          assert.equal(opts.sandbox, 'read-only')
          assert.equal(opts.config.mcp_servers.other.enabled, false)
          assert.equal(opts.config.features.image_generation, false)
          assert(opts.developerInstructions.includes('看图复核'))
          assert(!opts.developerInstructions.includes('cover art director'))
          return {
            thread: { id: 't', ephemeral: true },
            modelProvider: 'openai',
            sandbox: { type: 'readOnly' },
          }
        }
        assert.equal(method, 'turn/start')
        const { input, outputSchema } = opts
        assert.equal(input.length, mode === 'analyze' ? 2 : 3)
        assert(!JSON.stringify(input).includes('private.png'))
        assert.equal(input[0].type, 'text')
        assert.equal(outputSchema.additionalProperties, false)
        assert.deepEqual(Object.keys(outputSchema.properties), outputSchema.required)
        assert(
          input.slice(1).every((i) => i.type === 'image' && i.url.startsWith('data:image/jpeg;base64,/9j')),
        )
        const text = JSON.stringify(mode === 'analyze' ? { ok: true } : pass)
        listen({
          method: 'item/completed',
          params: {
            threadId: 't',
            turnId: 'r',
            item: mode === 'unexpected' ? { type: 'imageGeneration' } : { type: 'agentMessage', text },
          },
        })
        listen({
          method: 'turn/completed',
          params: { threadId: 't', turn: { id: 'r', status: 'completed' } },
        })
        return { turn: { id: 'r' } }
      },
    },
  )
  const ctl = new AbortController()
  const pic = Buffer.from([255, 216, 255, 217])
  const ask = (images) =>
    a.artVision.ask(ctl.signal, { task: 'look' }, images, {
      type: 'object',
      additionalProperties: false,
      properties: { ok: { type: 'boolean' } },
      required: ['ok'],
    })
  assert.deepEqual(await ask([pic]), { ok: true })
  mode = 'inspect'
  assert.deepEqual(await ask([pic, pic]), pass)
  mode = 'unexpected'
  await assert.rejects(ask([pic, pic]), /意外生图/)
})
test('A queued art task resumes only after the style gate is approved and survives a worker reload', async (t) => {
  const { a, p, project, shot, update, configure, media, flow, art } = await create(t, 'collaborative')
  const dataUrl = media()
  if (!dataUrl) return
  await configure({ preset: 'east', shot, staging: { placement: '窗边站立。' } })
  const style = (await art()).style
  await update('art_library', { libraryRevision: a.shelf.rev, style })
  let draws = 0
  a.imageWorker.render = async (plan) => {
    draws++
    return { dataUrl, prompt: plan.prompt }
  }
  const { task, reviewWait } = await update('start_imagegen', { shot, target: 'first', note: '风吹动窗帘。' })
  assert.match(reviewWait, /剧本/)
  const approve = (keys) => update('review_workflow', { keys, decision: 'approved' })
  await approve(['script'])
  await wait(20)
  assert.equal(draws, 0)
  assert.equal(p().imageTasks[0].scheduled, true)
  a.switchData()
  a.recoverImages()
  assert.equal((await art()).style.name, style.name)
  assert.equal((await art()).library[0].style.name, style.name)
  assert.equal((await art()).shots[0].staging.placement, '窗边站立。')
  assert.match(a.workflowView(p()).waitFor('images'), /美术/)
  assert.equal((await flow()).items.find((r) => r.gate === 'art').state, 'pending')
  await approve(['art'])
  await idle(a, p)
  assert.equal(draws, 1)
  assert.equal(p().imageTasks.find((t) => t.id === task).state, 'returned')
  const x = { project, asset: p().imageTasks[0].result, shot }
  await update('art_manual', { ...x, evidence: pass.evidence })
  a.switchData()
  assert.equal(a.artEntry(p(), x).status, 'pass')
})

test('A human decision made during automatic image analysis wins and prevents a stale repair', async (t) => {
  const { a, p, shot, configure, update, media, art } = await create(t)
  const dataUrl = media()
  if (!dataUrl) return
  await configure({ preset: 'film' })
  await update('art_options', { autoCheck: true, retries: 2 })
  let draws = 0
  a.imageWorker.render = async (plan) => {
    draws++
    return { dataUrl, prompt: plan.prompt }
  }
  a.artVision.ask = async (_signal, brief) => {
    await update('art_manual', { shot, asset: brief.plan.target.id, evidence: pass.evidence })
    return fix
  }
  await update('start_imagegen', { shot, target: 'first', note: '视觉请求期间手动复核' })
  await idle(a, p)
  assert.equal(draws, 1)
  const info = await art()
  assert.equal(info.recent.length, 1)
  assert.equal(info.recent[0].actor, 'human')
  assert.equal(info.candidates[0].status, 'pass')
})

test('The post-draw inspection protects only its own project until the visual result has settled', async (t) => {
  const { a, p, project, shot, configure, update, media, art } = await create(t)
  const dataUrl = media()
  if (!dataUrl) return
  await configure({ preset: 'east' })
  await update('art_options', { autoCheck: true, retries: 0 })
  const lock = await a.reserveData(a.cfg.data)
  lock.commit()
  t.after(lock.cancel)
  const second = await client(a, B)('create_project', { title: '另一个控制台' })
  const selection = (id) => ({
    project: id,
    revision: a.findProject(id).rev,
    storage: a.projectSummaries().find((r) => r.id === id).storage,
  })
  let held = false,
    problem
  a.imageWorker.render = async (plan) => ({ dataUrl, prompt: plan.prompt })
  a.artVision.ask = async () => {
    try {
      assert.equal(p().imageTasks[0].state, 'returned')
      assert.throws(() => a.checkedSelection(selection(project)), /处理素材/)
      assert.equal(a.checkedSelection(selection(second.project)).id, second.project)
      held = true
    } catch (error) {
      problem = error
      throw error
    }
    return pass
  }
  await update('start_imagegen', { shot, target: 'first', note: '审核中' })
  await idle(a, p)
  if (problem) throw problem
  assert(held)
  assert.equal((await art()).candidates[0].status, 'pass')
  assert.equal(a.checkedSelection(selection(project)).id, project)
})
