import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { actionFixture } from './action-fixture.mjs'

const realismGuide = fs.readFileSync('skills/shotweave-director/references/image-realism.md', 'utf8').trim()

async function setup(t) {
  const api = await actionFixture(t, { agent: true })
  const {
    project,
    shots: [shot],
  } = await api.invoke('human', 'create_project', {
    title: '渡口',
    shots: [{ title: '靠岸', description: '木舟靠岸。' }],
  })
  const p = api.findProject(project)
  const worker = api.imageWorker
  // No outbound connection, media binaries or real accounts in the unit suite.
  worker.render = async () => {
    throw Error('unexpected renderer call')
  }
  const start = (args) => api.invoke('human', 'start_imagegen', { project, revision: p.rev, ...args })
  const request = { shot, target: 'first', note: '雨刚停，船上留一盏灯。' }
  return { api, p, worker, start, project, shot, request }
}

test('only built-in image claims carry conditional realism guidance, separate from the brief', async (t) => {
  const { api, project } = await setup(t)
  for (const provider of ['codex_imagegen', 'client_api']) {
    const note = '纯水彩插图，' + provider
    const { task } = await api.invoke('agent', 'request_image', { project, target: 'reference', note })
    const plan = await api.invoke('agent', 'claim_image_task', { project, task, provider })
    assert.equal(plan.instructions.includes(realismGuide), provider === 'codex_imagegen')
    assert.equal(plan.note, note)
    assert(!plan.prompt.includes(realismGuide))
  }
})

test('portrait edit sends only the requested source and confirmed portrait, keeps role and voice locked', async (t) => {
  const { api, worker, start, p } = await setup(t)
  const root = api.dirOf(p.id)
  fs.mkdirSync(path.join(root, 'media'), { recursive: true })
  const source = crypto.randomUUID()
  for (const id of [source, 'portrait', 'other']) {
    const file = 'media/' + id + '.png'
    fs.writeFileSync(path.join(root, file), 'fixture')
    p.assets.push({ id, file, kind: 'image', name: id })
  }
  const role = '摆渡人'
  p.cast = [
    {
      role,
      portrait: 'portrait',
      portraitConfirmed: true,
      voiceConfirmed: true,
      audio: 'voice',
      description: '青灰色蓑衣',
    },
  ]
  p.shots[0].roles = [role]
  p.shots[0].acting = { skin: 'rain', scale: 'close' }
  const before = structuredClone(p.cast)
  let received
  worker.render = async (plan) => {
    received = plan
    return { prompt: plan.prompt }
  }
  worker.accept = async (live, id, pic) =>
    api.finish(
      live,
      live.imageTasks.find((v) => v.id === id),
      { id: 'new', kind: 'image', width: 16, height: 9 },
      pic,
    )
  await start({ role, target: 'portrait', source, note: '保留发型' })
  await worker.tail
  assert.deepEqual(
    received.refs.map((r) => r.id),
    [source, 'portrait'],
  )
  assert.equal(received.refs[1].path, path.join(root, 'media', 'portrait.png'))
  assert.match(received.prompt, /青灰色蓑衣/)
  assert.match(received.prompt, /鼻翼与眼下/)
  assert.doesNotMatch(received.prompt, /rain beads/)
  assert.match(received.prompt, /保留发型/)
  assert.deepEqual(p.cast, before)
  assert.equal(p.assets[0].parent, source)
  assert.equal(p.assets[0].role, role)
})

test('UI-only generation claims once, returns a candidate, and leaves MCP tickets alone', async (t) => {
  const { api, p, worker, start, project, request } = await setup(t)
  await assert.rejects(
    api.invoke('agent', 'start_imagegen', { project, revision: p.rev, ...request }),
    /不支持/,
  )
  await assert.rejects(api.invoke('human', 'start_imagegen', { project, revision: p.rev - 1, ...request }))
  await assert.rejects(start({ ...request, command: 'other' }))
  await assert.rejects(start({ ...request, source: 'missing' }))
  assert.equal(p.imageTasks?.length || 0, 0)
  const { task: other } = await api.invoke('agent', 'request_image', {
    project,
    target: 'reference',
    note: '巷口',
  })
  const { task } = await api.invoke('agent', 'request_image', { project, ...request })
  assert(!worker.busy)
  const gate = Promise.withResolvers()
  let calls = 0
  worker.render = async (plan, signal, notify) => {
    assert.match(plan.prompt, /木舟靠岸/)
    assert.match(plan.prompt, /留一盏灯/)
    assert.equal(plan.task, task)
    calls++
    notify('绘制')
    return gate.promise
  }
  worker.accept = async (live, id, pic) => {
    assert(pic.lease)
    return api.finish(
      live,
      live.imageTasks.find((v) => v.id === id),
      { id: 'new', kind: 'image', width: 80, height: 60 },
      pic,
    )
  }
  const result = await start({ task })
  assert.equal(result.task, task)
  assert(!result.lease)
  assert.equal(worker.status(project)[task], '绘制')
  assert.equal(p.imageTasks[0].provider, 'codex_imagegen')
  await assert.rejects(start(request), /已被领取/)
  await assert.rejects(api.invoke('agent', 'claim_image_task', { project, task }), /已被领取/)
  const lease = await api.invoke('agent', 'claim_image_task', { project, task: other })
  assert(lease.lease)
  gate.resolve({ prompt: request.note })
  await worker.tail
  assert.equal(calls, 1)
  assert.equal(p.imageTasks[0].state, 'returned')
  assert.deepEqual(p.shots[0].images, ['new'])
  assert.equal(p.assets[0].target, 'first')
  assert.equal(p.imageTasks[1].state, 'claimed')
  assert(!worker.busy)
})

test('cancel makes late results harmless, switching to MCP never restarts ImageGen', async (t) => {
  const { api, p, worker, start, project, request } = await setup(t)
  const gate = Promise.withResolvers()
  let signal,
    accepted = false
  worker.render = async (_, s) => {
    signal = s
    return gate.promise
  }
  worker.accept = async () => {
    accepted = true
  }
  const { task } = await start(request)
  assert.equal(p.shots[0].requests[0].id, p.imageTasks[0].request)
  await api.invoke('human', 'manage_image_task', { project, task, action: 'cancel' })
  assert(signal.aborted)
  await api.invoke('human', 'manage_image_task', { project, task, action: 'retry' })
  const fresh = await api.invoke('agent', 'claim_image_task', { project, task })
  gate.resolve({ prompt: 'late' })
  await worker.tail
  assert(!accepted)
  assert(fresh.lease)
  assert.equal(p.imageTasks[0].state, 'claimed')
  assert(!p.imageTasks[0].direct)
  assert.equal(p.imageTasks[0].provider, 'client_api')
})

test('queued work is serial, changed references require another click, failures are not silently retried', async (t) => {
  const { p, worker, start, request } = await setup(t)
  const gate = Promise.withResolvers()
  let calls = 0
  worker.render = async () => {
    calls++
    await gate.promise
    throw Error('连接中断')
  }
  const a = await start(request)
  const b = await start({ ...request, target: 'last' })
  assert.equal(calls, 1)
  assert.equal(worker.status(p.id)[b.task], '已排队')
  p.shots[0].description = '改成日落'
  gate.resolve()
  await worker.tail
  assert.equal(calls, 1)
  assert.match(p.imageTasks[0].message, /排队期间/)
  assert.match(p.imageTasks[1].message, /连接中断/)
  await start({ task: a.task })
  await worker.tail
  assert.equal(calls, 2)
  assert.equal(p.imageTasks.length, 2)
  assert(p.imageTasks.every((t) => t.state === 'failed' && !t.leaseHash))
})

test('revoking a project permission interrupts requests and prevents new submissions', async (t) => {
  const { api, p, worker, start, project, request } = await setup(t)
  let signal
  worker.render = async (_, s) => {
    signal = s
    return new Promise((resolve, reject) =>
      s.addEventListener('abort', () => reject(s.reason), { once: true }),
    )
  }
  await start(request)
  await api.invoke('human', 'rights', { project, rights: ['read', 'generate_image'] })
  assert(!signal.aborted)
  await api.invoke('human', 'rights', { project, rights: ['read', 'generate_video'] })
  await worker.tail
  assert(signal.aborted)
  assert.equal(p.imageTasks[0].state, 'failed')
  await assert.rejects(start(request), /未授权「图片生成」/)
  assert.equal(p.assets.length, 0)
})

test('restart interrupts only direct generation and retains independent client claims', async (t) => {
  const { api, p, worker, project, request } = await setup(t)
  for (const target of ['first', 'last']) {
    const { task } = await api.invoke('agent', 'request_image', { project, ...request, target })
    await api.invoke('agent', 'claim_image_task', {
      project,
      task,
      provider: target === 'last' ? 'codex_imagegen' : 'client_api',
    })
  }
  p.imageTasks[0].direct = true
  api.recoverImages()
  assert.equal(p.imageTasks[0].state, 'failed')
  assert.match(p.imageTasks[0].message, /重启/)
  assert.equal(p.imageTasks[1].state, 'claimed')
  assert(!worker.busy)
})

test('Codex bridge accepts only matching image events, attaches references, and rejects API-key mode and text paths', async (t) => {
  const { imageTurn } = await actionFixture(t)
  async function simulate(mode) {
    let listen,
      turns = 0
    const ctl = new AbortController()
    const rpc = async (method, a) => {
      if (method === 'account/read') return { account: { type: mode === 'api' ? 'apiKey' : 'chatgpt' } }
      if (method === 'config/read')
        return { config: { mcp_servers: { other: {} }, features: { image_generation: mode !== 'off' } } }
      if (method === 'thread/start') {
        assert(a.ephemeral)
        assert(a.developerInstructions.includes(realismGuide))
        assert.equal(a.sandbox, 'read-only')
        assert.equal(a.config.mcp_servers.other.enabled, false)
        if (mode === 'cancel') ctl.abort(Error('cancelled'))
        return {
          thread: { id: 't', ephemeral: true },
          sandbox: { type: 'readOnly' },
          modelProvider: 'openai',
        }
      }
      if (method === 'thread/images/read') {
        assert.deepEqual(a, { itemId: 'g', threadId: 't', turnId: 'r', index: 0 })
        return { result: 'iVBORw==' }
      }
      assert.equal(method, 'turn/start')
      assert.equal(++turns, 1)
      assert(!a.input[0].text.includes('private.png'))
      assert.deepEqual(a.input[1], { type: 'localImage', path: 'private.png' })
      const image = { id: 'g', type: 'imageGeneration', status: 'completed' }
      const emit = (item, threadId = 't', turnId = 'r') =>
        listen({ method: 'item/completed', params: { threadId, turnId, item } })
      emit(image, 'unrelated')
      emit(image, 't', 'old')
      emit({ type: 'agentMessage', text: 'private.png' })
      if (mode === 'ok') emit(image)
      if (mode === 'quota') emit({ ...image, status: 'failed', failure: 'usage limit' })
      listen({ method: 'turn/completed', params: { threadId: 't', turn: { id: 'r', status: 'completed' } } })
      return { turn: { id: 'r' } }
    }
    return imageTurn(
      { prompt: 'portrait', refs: [{ path: 'private.png', role: '访客' }] },
      '.',
      rpc,
      (f) => (listen = f),
      ctl.signal,
      () => {},
    )
  }
  assert.equal((await simulate('ok')).dataUrl, 'data:image/png;base64,iVBORw==')
  await assert.rejects(simulate('api'), /ChatGPT/)
  await assert.rejects(simulate('off'), /已关闭/)
  await assert.rejects(simulate('cancel'), /cancelled/)
  await assert.rejects(simulate('text'), /没有返回/)
  await assert.rejects(simulate('quota'), /额度/)
})
