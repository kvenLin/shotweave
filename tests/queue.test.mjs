import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { execFileSync, spawn } from 'node:child_process'
import { createServer } from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { build } from 'esbuild'

async function moduleFrom(file) {
  const { outputFiles } = await build({
    entryPoints: [file],
    write: false,
    bundle: true,
    platform: 'node',
    format: 'esm',
  })
  return import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
}
test('Video families share a precision setting and respect per-shot overrides', async () => {
  const { videoModel, videoSize } = await moduleFrom('studio/video.ts')
  for (const [profile, reference, quant] of [
    ['fl', 'ref', 'w4a8'],
    ['nv', 'ref_nv', 'nvfp4'],
    ['int8', 'ref_int8', 'int8'],
  ]) {
    assert.equal(videoModel('reference', 'auto', { profile }).selected, reference)
    assert.equal(videoModel('reference', profile, { profile: 'fl' }).quant, quant)
    for (const mode of ['text', 'frames'])
      assert.equal(videoModel(mode, 'auto', { profile }).selected, profile)
  }
  assert.equal(videoSize('16:9', 'wide'), '1536x864')
  assert.equal(videoSize('9:16', 'wide'), '864x1536')
  assert.throws(() => videoSize('4:3', 'wide'), /画幅/)
})
test('Masked sampling reports actual partial denoise steps without counting encoder progress', async () => {
  const { telaProgress } = await moduleFrom('studio/progress.ts')
  const updates = []
  const send = telaProgress({ video: (v) => updates.push(v), report: () => {} }, 8, () => {}, true)
  send('encode 3/4 ███\rdone 2/2 ████ 36.8 s\n')
  assert.deepEqual(updates, [{ step: 2, totalSteps: 2 }])
})
test('Window sampling reports actual total work for 8-step, four-window renders', async () => {
  const { telaProgress } = await moduleFrom('studio/progress.ts')
  const updates = [],
    progress = []
  const push = telaProgress({ video: (x) => updates.push(x), report: (v) => progress.push(v) }, 8, () => {})
  push('loading 4/50 blocks\rstep 1/32 ▒\rstep 2/3')
  push('2 ▒\rstep 2/32\rdone 32/32 ████ 240.0 s\n')
  assert.deepEqual(
    updates.map((x) => x.step),
    [1, 2, 32],
  )
  assert.equal(updates.at(-1).windowCount, 4)
  assert.equal(updates.at(-1).totalSteps, 32)
  assert.ok(progress.at(-1) > 0.8)
})
test('CLI parses real HUD stages across split chunks without counting resident blocks as steps', async () => {
  const { telaProgress } = await moduleFrom('studio/progress.ts')
  const records = [],
    steps = [],
    log = []
  const send = telaProgress(
    { report: (v, s) => records.push([v, s]), video: (v) => steps.push(v.step) },
    8,
    (s) => log.push(s),
  )
  send('loading ███ 29/50 blocks · 4.5 s\r\nvram 14.0 GB 8/8 res\nencode ▓ 0.3 s\n\x1b[')
  send('31mstep 1/8 ▓\x1b[K\rstep 1/8 ▒\rstep 2/')
  send('8 ▓ \rstep 1/8 ▓\n▀▀▀\n✦ decode ███\ndone 8/8 ███\nsaved test.mp4\n')
  assert.deepEqual(steps, [1, 2, 8])
  assert.match(records[0][1], /29 \/ 50/)
  assert.match(records.at(-1)[1], /写入/)
  assert.ok(records.every(([v], i) => !i || v >= records[i - 1][0]))
  assert.doesNotMatch(log.join(''), /\x1b|▀/)
})
async function harness(t, overrides = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'shotweave-queue-'))
  const models = path.join(home, 'models')
  const bridge = { calls: 0, budget: '12gb', submissions: [], cancelled: [], progress: 42, fail: false }
  const server = createServer(async (req, res) => {
    bridge.calls++
    let body = ''
    for await (const chunk of req) body += chunk
    const { id, params, method } = JSON.parse(body)
    const arg = params?.arguments
    let payload
    switch (params?.name) {
      case 'tela_task_status':
        payload = { running: false }
        break
      case 'tela_workflows':
        payload = {
          workflows: [
            {
              kind: 'video',
              name: 'NV',
              checkpoint: 'minimax-h3-fl2va-nvfp4.safetensors',
              engine: { quant_dit: 'nvfp4', vram_budget: bridge.budget },
            },
          ],
        }
        break
      case 'tela_status':
        payload = { online: true, config: { models_dir: models } }
        break
      case 'tela_batch_submit':
        bridge.submissions.push(arg.jobs[0])
        payload = { batch_id: 'batch-' + bridge.submissions.length }
        break
      case 'tela_output_files':
        payload = { items: [{ name: path.basename(bridge.output), absolute_path: bridge.output }] }
        break
      case 'tela_batch_status':
        if (bridge.output) {
          payload = {
            items: [
              { id: arg.batch_id + '-job', status: 'done', result: { name: path.basename(bridge.output) } },
            ],
          }
          break
        }
        payload = {
          items: [
            {
              id: arg.batch_id + '-job',
              status: bridge.fail ? 'failed' : 'running',
              error: 'Test failure',
              progress: bridge.progress,
              progress_stage: '采样',
            },
          ],
        }
        break
      case 'tela_batch_cancel':
        bridge.cancelled.push(arg.job_id)
        payload = { ok: true }
        break
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({
        jsonrpc: '2.0',
        id,
        result: method === 'tools/call' ? { content: [{ type: 'text', text: JSON.stringify(payload) }] } : {},
      }),
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const config = {
    models,
    port: server.address().port,
    profile: 'nv',
    budget: '16gb',
    paused: true,
    engine: 'mcp',
    tela: path.join(home, 'absent.exe'),
    ...overrides,
  }
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify(config))
  const port = 22000 + Math.floor(Math.random() * 32000)
  const url = 'http://127.0.0.1:' + port
  const launch = () =>
    spawn(process.execPath, ['--import', './tests/absent-ace.mjs', path.resolve('dist/main.cjs'), 'serve'], {
      windowsHide: true,
      env: { ...process.env, SHOTWEAVE_HOME: home, SHOTWEAVE_PORT: String(port) },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
  let child = launch()
  t.after(async () => {
    server.close()
    server.closeAllConnections()
    if (child.exitCode === null) {
      child.kill()
      await once(child, 'exit')
    }
    fs.rmSync(home, { recursive: true, force: true })
  })
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(() => {
      throw Error('server exited')
    }),
  ])
  let { token } = JSON.parse(fs.readFileSync(path.join(home, 'bridge.json'), 'utf8'))
  async function restart() {
    const exit = once(child, 'exit')
    child.kill()
    await exit
    child = launch()
    await Promise.race([
      once(child.stdout, 'data'),
      once(child, 'exit').then(() => {
        throw Error('restart failed')
      }),
    ])
    token = JSON.parse(fs.readFileSync(path.join(home, 'bridge.json'), 'utf8')).token
  }
  async function post(name, args = {}, agent = false, space = '') {
    const r = await fetch(url + (agent ? '/agent' : '/api'), {
      method: 'POST',
      headers: { 'X-ShotWeave': '1', ...(agent ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify({ name, args, space }),
    })
    const result = await r.json()
    if (!r.ok) throw Error(result.error)
    return result
  }
  async function until(job, state) {
    for (let i = 0; i < 250; i++) {
      const [j] = await post('list_jobs', { job })
      if (j?.state === state) return j
      await wait(50)
    }
    assert.fail(JSON.stringify(await post('list_jobs', { job })))
  }
  return { url, post, bridge, until, home, restart }
}
test('Two consoles survive service restart; an approval resumes exactly once while another project uses a free lane', async (t) => {
  const { bridge, post, restart, until, url } = await harness(t)
  const consoleAt =
    (space) =>
    (name, args = {}, agent = true) =>
      post(name, args, agent, space)
  const spaceA = 'c'.repeat(32),
    spaceB = 'd'.repeat(32)
  const A = consoleAt(spaceA),
    B = consoleAt(spaceB)
  const create = (call, title, workflow) =>
    call('create_project', {
      title,
      idea: '晴天',
      workflow,
      shots: [{ title: '远景', english: 'A boat floats in the harbor.' }],
    })
  const a = await create(A, '第一部'),
    b = await create(B, '第二部', { mode: 'auto' })
  const enqueue = (call, p) => call('generate_shot', { project: p.project, shot: p.shots[0], kind: 'video' })
  const held = await enqueue(A, a)
  assert.match(held.reviewWait, /剧本/)
  const second = await enqueue(B, b)
  assert.equal((await until(second.job, 'queued')).position, 1)
  assert.equal((await A('list_jobs')).length, 1)
  assert.equal((await B('list_jobs')).length, 1)
  await restart()
  for (const [space, project] of [
    [spaceA, a.project],
    [spaceB, b.project],
  ]) {
    const state = await (await fetch(url + '/state?space=' + space)).json()
    assert.equal(state.project.id, project)
    assert.equal(state.workflow.project, project)
  }
  bridge.budget = '16gb'
  bridge.fail = true
  await post('config', { paused: false })
  await until(second.job, 'failed')
  assert.equal(bridge.submissions.length, 1)
  assert.match((await until(held.job, 'queued')).reviewWait, /剧本/)
  const review = { project: a.project, revision: a.revision, keys: ['script', 'board'], decision: 'approved' }
  await assert.rejects(A('review_workflow', review), /不支持/)
  await A('review_workflow', review, false)
  await assert.rejects(A('review_workflow', review, false), /已更新/)
  // A deliberately failing mock proves dispatch without model weights, GPU work or calls to external accounts.
  const failed = await until(held.job, 'failed')
  assert.match(failed.message, /Test failure/)
  assert.equal(bridge.submissions.length, 2)
  await restart()
  assert.equal(
    (await A('get_workflow', { project: a.project })).items.find((x) => x.key === 'board').state,
    'approved',
  )
  assert.equal((await until(held.job, 'failed')).id, held.job)
  assert.equal(bridge.submissions.length, 2)
})
test('Pilot approval resumes the batch and carries the two selected takes through a real export', async (t) => {
  const { bridge, post, restart, until, home } = await harness(t)
  const output = path.join(home, 'take.mp4')
  execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=320x180:rate=24',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=48000:cl=stereo',
      '-t',
      '1',
      '-c:v',
      'libx264',
      '-c:a',
      'aac',
      output,
    ],
    { windowsHide: true },
  )
  bridge.budget = '16gb'
  bridge.output = output
  const { project, shots } = await post('create_project', {
    title: '归航',
    ratio: '16:9',
    idea: '船离开码头',
    shots: [
      { title: '试拍', english: 'A boat floats.' },
      { title: '远景', english: 'The boat sails away.' },
    ],
  })
  const queue = (shot) => post('generate_shot', { project, shot, kind: 'video' })
  const review = async (keys) => {
    const { revision } = await post('get_workflow', { project })
    await post('review_workflow', { project, revision, keys, decision: 'approved' })
  }
  const second = await queue(shots[1])
  const first = await queue(shots[0])
  await review(['script', 'board'])
  await post('config', { paused: false })
  await until(first.job, 'done')
  assert.equal(bridge.submissions.length, 1)
  assert.match((await until(second.job, 'queued')).reviewWait, /待审核/)
  await restart()
  assert.match((await until(second.job, 'queued')).reviewWait, /待审核/)
  await review(['shot:' + shots[0]])
  await until(second.job, 'done')
  assert.equal(bridge.submissions.length, 2)
  const film = { project, confirm: true, size: 720 }
  await assert.rejects(post('export_film', film), /人工/)
  await review(['shot:' + shots[1]])
  const flow = await post('get_workflow', { project })
  assert.deepEqual(flow.blockers, [])
  const done = await until((await post('export_film', film)).job, 'done')
  const ready = await post('get_project', { project })
  assert.equal(ready.exports[0].id, done.result)
  assert.equal(ready.shots.filter((shot) => shot.take && shot.review === 'approved').length, 2)
  assert.equal(bridge.submissions.length, 2)
})
test('Paused AI jobs recheck video permission before contacting the local engine', async (t) => {
  const { post, bridge, until } = await harness(t)
  const {
    project,
    shots: [shot],
  } = await post('create_project', {
    workflow: { mode: 'auto' },
    title: '队列权限',
    shots: [{ title: '出发', english: 'A boat leaves the harbor.' }],
  })
  const queue = () => post('generate_shot', { project, shot, kind: 'video' }, true)
  const denied = await queue()
  await post('rights', { project, rights: ['read', 'generate_image'] })
  await post('config', { paused: false })
  assert.match((await until(denied.job, 'failed')).message, /权限已撤销/)
  assert.equal(bridge.submissions.length, 0)
  await post('config', { paused: true })
  await post('rights', { project, rights: ['read', 'generate_image', 'generate_video'] })
  const allowed = await queue()
  await post('rights', { project, rights: ['read', 'generate_video'] })
  bridge.budget = '16gb'
  bridge.fail = true
  await post('config', { paused: false })
  await until(allowed.job, 'failed')
  assert.equal(bridge.submissions.length, 1)
})
test('Long take contracts, planned cuts, protected retries and invalid combinations', async (t) => {
  const { post } = await harness(t, { engine: 'managed' })
  const { project, shots } = await post('create_project', {
    workflow: { mode: 'auto' },
    title: '长镜头测试',
    ratio: '2.39:1',
    shots: [
      {
        title: 'Wind',
        seconds: 10,
        english: 'The door opens. || A gust turns a page. || It settles. || Shadows drift.',
      },
      { title: 'Lake', seconds: 30, english: 'A boat drifts slowly.' },
    ],
  })
  const args = { project, shot: shots[0], continuity: { mode: 'long' } }
  const preview = await post('inspect_prompt', args)
  assert.deepEqual(preview.video.continuity, {
    mode: 'long',
    renderFrames: 243,
    outputFrames: 240,
    window: { frames: 90, overlap: 22, estimated: 4, blend: 'warmup:4:5' },
  })
  assert.equal(preview.video.size, '1280x544')
  assert.equal(preview.prompt.split('||').length, 4)
  assert.ok(preview.prompt.split('||').every((x) => x.includes('non_diegetic_music:')))
  assert.equal((await post('inspect_prompt', { project, shot: shots[1] })).video.continuity.outputFrames, 720)
  const j = await post('generate_shot', {
    ...args,
    kind: 'video',
    expectedPrompt: preview.prompt,
    revision: preview.revision,
  })
  const [q] = await post('list_jobs', j)
  assert.deepEqual(q.video, preview.video)
  assert.equal(q.video.budget, '16gb')
  await post('cancel_job', j)
  const retry = await post('retry_job', j)
  assert.deepEqual((await post('list_jobs', retry))[0].video, q.video)
  await post('cancel_job', retry)
  await assert.rejects(post('generate_shot', { ...args, kind: 'enhance' }), /超分/)
  await assert.rejects(
    post('inspect_prompt', { ...args, continuity: { mode: 'long', windowFrames: 56, overlap: 39 } }),
    /重叠/,
  )
  await assert.rejects(
    post('inspect_prompt', { ...args, continuity: { mode: 'extend', source: 'previous', seconds: 4 } }),
    /上一镜/,
  )
  await assert.rejects(
    post('inspect_prompt', {
      ...args,
      continuity: { mode: 'extend', source: 'current', seconds: 2, path: 'outside.mp4' },
    }),
  )
  await assert.rejects(
    post('generate_shot', {
      ...args,
      kind: 'video',
      continuity: { mode: 'extend', source: 'current', seconds: 2 },
    }),
    /revision/,
  )
})
test('Multi-frame history respects actual out-points, frame ownership and reference binding', async () => {
  const { planContinuity, continuityArgs, effectiveShot } = await moduleFrom('studio/continuity.ts')
  const s = {
    id: 's',
    mode: 'frames',
    refs: ['image'],
    take: 'cut',
    takes: ['cut'],
    trimIn: 0.5,
    trimOut: 3.5,
    steps: 8,
    seconds: 6,
    prompt: 'do not replay',
  }
  const next = { ...s, id: 'next', take: '', takes: [] }
  const p = { shots: [s, next], assets: [{ id: 'cut', kind: 'video', duration: 9 }] }
  const ext = { mode: 'extend', source: 'current', seconds: 7, prompt: 'walk' }
  const plan = planContinuity(p, s, ext)
  assert.deepEqual(
    [plan.trimIn, plan.trimOut, plan.history, plan.prefix, plan.added, plan.outputFrames, plan.renderFrames],
    [0.5, 3.5, 39, 72, 168, 240, 209],
  )
  assert.deepEqual(continuityArgs(plan, 8, true).slice(0, 2), ['--extend', 'history.mp4:39'])
  assert.equal(continuityArgs(plan, 8, false)[1], 'history.mp4:39:no-audio')
  const fromPrevious = planContinuity(p, next, { ...ext, source: 'previous' })
  assert.equal(fromPrevious.outputFrames, 168)
  assert.equal(fromPrevious.take, 'cut')
  assert.deepEqual(effectiveShot(s, ext).refs, [])
  assert.deepEqual(effectiveShot({ ...s, mode: 'reference' }, ext).refs, ['image'])
  assert.equal(effectiveShot(s, ext).prompt, 'walk')
  assert.equal(s.prompt, 'do not replay')
  assert.throws(() => planContinuity(p, s, { ...ext, historyFrames: 90 }), /不足/)
  assert.throws(() => planContinuity(p, s, { ...ext, historyFrames: 22, audio: true }), /原声/)
  p.assets[0].archived = true
  assert.throws(() => planContinuity(p, s, ext), /可用/)
})
test(
  'Serial queue, resume, strict budget, live updates, cancellation and protected retries',
  { timeout: 28000 },
  async (t) => {
    const { url, post, bridge, until } = await harness(t)
    const { project, shots } = await post('create_project', {
      workflow: { mode: 'auto' },
      title: 'Queue',
      ratio: '16:9',
      shots: ['First', 'Second'].map((title) => ({
        title,
        description: '小船入港',
        english: 'A wooden boat enters the empty harbor and comes to rest in soft morning sunlight.',
      })),
    })
    const ref = { project, shot: shots[0] }
    const args = { ...ref, kind: 'video', quality: 'wide' }
    const inspect = await post('inspect_prompt', ref)
    assert.equal(inspect.video.budget, '16gb')
    assert.equal(inspect.video.model, 'FL2VA NVFP4')
    const pose = await post('setup_plan', { profile: 'pose' })
    assert.ok(pose.items.some((v) => v.id === 'rtmpose' && v.size === 54330887 && v.sha256.length === 64))
    assert.ok(pose.items.every((v) => ['ffmpeg', 'rtmpose', 'uv'].includes(v.id)))
    for (const profile of ['ref', 'ref_nv', 'ref_int8']) {
      const plan = await post('setup_plan', { profile })
      assert.ok(
        plan.items.some((v) => v.id === profile && v.sha256.length === 64 && v.location.includes('ref2va')),
      )
      assert.ok(plan.items.some((v) => v.id === 'pika'))
    }
    const first = await post('generate_shot', args)
    const second = await post('generate_shot', { ...args, shot: shots[1] })
    assert.deepEqual(
      (await post('list_jobs')).map((v) => [v.id, v.position]),
      [
        [first.job, 1],
        [second.job, 2],
      ],
    )
    await assert.rejects(post('generate_shot', args), /排队/)
    await assert.rejects(post('config', { budget: '12gb' }), /队列/)
    await post('cancel_job', second)
    await post('config', { paused: false })
    const mismatch = await until(first.job, 'failed')
    assert.match(mismatch.message, /显存预算/)
    assert.equal(bridge.submissions.length, 0)
    await post('config', { engine: 'auto' })
    const fallback = await post('retry_job', first)
    const cli = await until(fallback.job, 'failed')
    assert.equal(cli.video.route, 'cli')
    assert.match(cli.video.routeReason, /预算/)
    assert.equal(cli.video.budget, '16gb')
    assert.equal(bridge.submissions.length, 0)
    bridge.budget = '16gb'
    const sse = await fetch(url + '/queue-events', { signal: AbortSignal.timeout(10000) })
    const reader = sse.body.pipeThrough(new TextDecoderStream()).getReader()
    const live = await post('retry_job', first)
    let data = ''
    while (!data.includes('采样')) {
      const r = await reader.read()
      assert.ok(!r.done)
      data += r.value
    }
    await reader.cancel()
    assert.match(data, /batch-1/)
    assert.doesNotMatch(data, /recipe|wooden boat/)
    const j = await until(live.job, 'running')
    assert.equal(j.retryOf, first.job)
    assert.equal(j.video.route, 'mcp')
    assert.equal(j.video.size, '1536x864')
    assert.equal(j.progress, 0.42)
    assert.equal(bridge.submissions[0].overrides.engine.vram_budget, '16gb')
    assert.equal(bridge.submissions[0].overrides.engine.quant_dit, 'nvfp4')
    const next = await post('retry_job', second)
    assert.equal((await until(next.job, 'queued')).position, 1)
    await post('config', { paused: true })
    await post('cancel_job', live)
    await until(live.job, 'cancelled')
    assert.deepEqual(bridge.cancelled, ['batch-1-job'])
    assert.equal(bridge.submissions.length, 1)
    bridge.fail = true
    await post('config', { paused: false })
    await until(next.job, 'failed')
    assert.equal(bridge.submissions.length, 2)
    await post('edit_shot', { ...ref, values: { seed: 999 } })
    await assert.rejects(post('retry_job', first), /重新核对/)
  },
)
test('Legacy Studio paths migrate without probing the bridge or changing a model directory', async (t) => {
  const pathInStudio = path.resolve('legacy', 'resources', 'bin', 'tela.exe')
  const { post, bridge, home, until } = await harness(t, { engine: 'auto', tela: pathInStudio })
  const info = await post('inspect_environment')
  assert.equal(info.engine, 'managed')
  assert.equal(info.runtime.executable, '')
  assert.equal(info.bridge.disabled, true)
  const config = JSON.parse(fs.readFileSync(path.join(home, 'config.json')))
  assert.equal(config.models, path.join(home, 'models'))
  assert.equal(config.tela, '')
  assert.equal(config.budget, '16gb')
  assert.equal(config.profile, 'nv')
  const {
    project,
    shots: [shot],
  } = await post('create_project', {
    workflow: { mode: 'auto' },
    title: 'Migration',
    shots: [{ english: 'A small boat moves slowly across an empty lake at dawn.' }],
  })
  const { job } = await post('generate_shot', { project, shot, kind: 'video' })
  await post('config', { paused: false })
  const record = await until(job, 'failed')
  assert.match(record.message, /独立引擎/)
  assert.equal(record.video.engine, 'managed')
  assert.equal(bridge.calls, 0)
})
