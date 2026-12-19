import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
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
      case 'tela_batch_status':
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
  const child = spawn(process.execPath, [path.resolve('dist/main.cjs'), 'serve'], {
    windowsHide: true,
    env: { ...process.env, SHOTWEAVE_HOME: home, SHOTWEAVE_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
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
  async function post(name, args = {}) {
    const r = await fetch(url + '/api', {
      method: 'POST',
      headers: { 'X-ShotWeave': '1' },
      body: JSON.stringify({ name, args }),
    })
    const result = await r.json()
    if (!r.ok) throw Error(result.error)
    return result
  }
  async function until(job, state) {
    for (let i = 0; i < 120; i++) {
      const [j] = await post('list_jobs', { job })
      if (j?.state === state) return j
      await wait(50)
    }
    assert.fail(JSON.stringify(await post('list_jobs', { job })))
  }
  return { url, post, bridge, until, home }
}
test(
  'Serial queue, resume, strict budget, live updates, cancellation and protected retries',
  { timeout: 28000 },
  async (t) => {
    const { url, post, bridge, until } = await harness(t)
    const { project, shots } = await post('create_project', {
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
