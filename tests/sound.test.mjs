import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { actionFixture } from './action-fixture.mjs'

// No account, credentials, model calls or real downloads. Exercise the production
// RPC client and worker with a synthetic PCM file and an in-memory connector.
const brief = {
  name: 'private candidate name',
  kind: 'effect',
  duration: 1.2,
  caption: 'one soft wooden tap',
  seed: 0,
}
const receiptId = 'synthetic-receipt'
const note = (text) => ({ type: 'text', text })
function receipt(status, more = {}) {
  return { content: [note(JSON.stringify({ status, task_id: receiptId, ...more }))] }
}
const link = (ext, size, stem = 'sound-1.2s-0123456789ab') => ({
  type: 'resource_link',
  name: stem + '.' + ext,
  uri: 'sediment://synthetic-object',
  size,
  mimeType: ext === 'wav' ? 'audio/wav' : 'application/octet-stream',
  _meta: { 'openai/downloadUrl': 'https://sdmnttest.oaiusercontent.com/' + ext + '?test=opaque' },
})
function complete(...links) {
  return { content: [...links, note('Task ID: ' + receiptId)] }
}
function silence() {
  const buf = Buffer.alloc(44 + 19200)
  buf.write('RIFF')
  buf.writeUInt32LE(buf.length - 8, 4)
  buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(8000, 24)
  buf.writeUInt32LE(16000, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(buf.length - 44, 40)
  return buf
}
const pcm = silence(),
  dat = Buffer.from('synthetic companion')
const wavLink = () => link('wav', pcm.length),
  datLink = () => link('dat', dat.length)
const downloads = []
function download(url, opts) {
  const parsed = new URL(url)
  assert.equal(parsed.host, 'sdmnttest.oaiusercontent.com')
  assert.equal(opts.credentials, 'omit')
  assert.equal(opts.redirect, 'error')
  downloads.push(parsed.pathname)
  return new Response(parsed.pathname === '/wav' ? pcm : dat)
}
async function fixture(
  t,
  handle = () => {
    throw Error('Unexpected remote operation')
  },
) {
  const calls = []
  const connector = 'connector_openai_audiogen'
  const api = await actionFixture(t, { ace: 'disabled', engine: 'managed' }, async (method, p, signal) => {
    calls.push([method, p])
    if (method === 'account/read') return { account: { type: 'chatgpt' } }
    if (method === 'config/read') return { config: { mcp_servers: { shotweave: { enabled: true } } } }
    if (method === 'thread/start') {
      assert(p.ephemeral)
      assert.equal(p.sandbox, 'read-only')
      assert.equal(p.config.mcp_servers.shotweave.enabled, false)
      return { thread: { id: 'test', ephemeral: true }, sandbox: { type: 'readOnly' } }
    }
    if (method === 'mcpServerStatus/list') {
      assert.equal(p.connectorId, connector)
      const tools = Object.fromEntries(
        ['sound.generate_audio', 'sound.get_audio_result'].map((name) => [
          name,
          { name, _meta: { connector_id: connector } },
        ]),
      )
      return { data: [{ name: 'codex_apps', runtimeStatus: 'connected', tools }] }
    }
    assert.equal(method, 'mcpServer/tool/call')
    assert.equal(p.server, 'codex_apps')
    assert.equal(p.threadId, 'test')
    return handle(p.tool, p.arguments, signal)
  })
  const { project } = await api.invoke('agent', 'create_project', { title: 'Private project', shots: [] })
  const read = () => api.findProject(project)
  const call = (name, args = {}, actor = 'agent') =>
    api.invoke(actor, name, {
      project,
      ...(name === 'inspect_music' ? {} : { revision: read().rev }),
      ...args,
    })
  const rights = (rights = ['read', 'generate_sound']) => api.invoke('human', 'rights', { project, rights })
  const run = async () => {
    api.cfg.paused = false
    try {
      await api.pump()
    } finally {
      api.cfg.paused = true
    }
  }
  const context = () => {
    const folder = path.join(api.home, randomUUID())
    fs.mkdirSync(folder)
    return {
      folder,
      signal: new AbortController().signal,
      check() {},
      update() {},
      download,
      wait: async () => {},
    }
  }
  return { api, calls, project, read, call, rights, run, context }
}

test('audio routing honors explicit provider, grants, capability and service availability before submission', async (t) => {
  const { api } = await fixture(t)
  const yes = { allowed: true, ready: true },
    down = { allowed: true, ready: false },
    no = { allowed: false }
  const route = (kind, duration, provider = 'auto', sound = yes, ace = yes) =>
    api.selectAudio({ kind, duration, provider }, { sound, ace })
  for (const kind of ['instrumental', 'ambience', 'effect']) {
    for (const duration of [0.1, 1.2, 180]) {
      const value = route(kind, duration)
      assert.equal(value.tool, 'generate_sound')
      assert(value.ready)
    }
  }
  for (const args of [
    ['vocals', 30],
    ['instrumental', 181],
    ['instrumental', 600],
    ['instrumental', 20, 'ace'],
    ['instrumental', 10, 'auto', no],
    ['instrumental', 10, 'auto', down],
  ]) {
    const value = route(...args)
    assert.equal(value.tool, 'generate_music')
    assert(value.ready)
  }
  for (const args of [
    ['effect', 1, 'ace'],
    ['ambience', 181],
    ['vocals', 30, 'sound'],
    ['instrumental', 181, 'sound'],
    ['instrumental', 1.23],
    ['instrumental', 1.2, 'ace'],
    ['vocals', 601],
    ['effect', 2, 'auto', no],
    ['instrumental', 40, 'sound', down],
    ['instrumental', 30, 'ace', yes, down],
  ]) {
    assert.equal(route(...args).ready, false, JSON.stringify(args))
  }
})

test('independent opt-in, read grant, revision, preview and strict Sound contract', async (t) => {
  const { api, calls, project, read, call, rights, run } = await fixture(t)
  assert(!read().rights.includes('generate_sound'))
  const intent = { kind: 'effect', duration: brief.duration }
  assert.equal((await call('inspect_music', { intent, checkSound: true })).route.ready, false)
  assert.deepEqual(calls, [])
  await rights(['read', 'generate_music'])
  await assert.rejects(call('generate_sound', brief), /ChatGPT Sound/)
  await rights(['generate_sound'])
  await assert.rejects(call('generate_sound', brief), /读取/)
  await rights()
  await assert.rejects(call('generate_music', { caption: 'a study', duration: 4 }), /本地音乐生成/)
  await assert.rejects(api.invoke('agent', 'generate_sound', { project, ...brief }), /revision/)
  for (const bad of [
    { revision: read().rev + 1 },
    { duration: 180.1 },
    { duration: 0.11 },
    { kind: 'vocals' },
    { lyrics: 'secret' },
    { bpm: 120 },
    { task_id: 'user' },
    { retry_task_id: 'user' },
    { provider: 'ace' },
    { files: ['local'] },
    { seed: -1 },
    { voice_id: 'unknown' },
  ]) {
    await assert.rejects(call('generate_sound', { ...brief, ...bad }))
  }
  assert.equal(calls.length, 0)
  await call('inspect_music', { intent: { kind: 'instrumental', duration: 30, provider: 'ace' } })
  await call('inspect_music', { intent: { kind: 'vocals', duration: 20 } })
  const offline = await call('inspect_music', { intent, checkSound: false })
  assert(!offline.route.ready)
  assert.match(offline.route.reason, /尚未检测/)
  assert.equal(calls.length, 0)
  const data = await call('inspect_music', { intent })
  assert.equal(data.route.tool, 'generate_sound')
  assert(data.route.ready && data.sound.ready)
  assert(!calls.some(([m]) => m === 'mcpServer/tool/call'))
  const { job } = await call('generate_sound', brief)
  await assert.rejects(call('generate_sound', brief), /排队/)
  const [view] = await api.invoke('agent', 'list_jobs', { job })
  assert.equal(view.action, 'sound')
  assert(!view.recipe)
  assert(!JSON.stringify(view).includes(brief.caption))
  const count = calls.length
  await rights(['read'])
  await run()
  assert.equal(api.jobs[0].state, 'failed')
  assert.equal(calls.length, count)
  assert.equal(read().assets.length, 0)
})

test('submission sends only the sound brief, saves one verified pending asset and keeps the mix untouched', async (t) => {
  const requests = []
  const { api, call, read, run, rights, project } = await fixture(t, async (tool, args) => {
    requests.push([tool, args])
    return complete(wavLink(), datLink())
  })
  await rights()
  t.mock.method(globalThis, 'fetch', download)
  const before = read().music
  const { job } = await call('generate_sound', brief)
  await run()
  assert.equal(api.jobs[0].state, 'done', api.jobs[0].message)
  assert.deepEqual(requests, [
    [
      'sound.generate_audio',
      {
        caption: { description: 'Isolated sound effect, no speech or music. ' + brief.caption },
        seconds: 1.2,
        seed: 0,
      },
    ],
  ])
  assert.equal(read().music, before)
  const [asset] = read().assets
  assert.equal(asset.review, 'pending')
  assert.equal(asset.sound.job, job)
  assert.equal(asset.sound.continuation, true)
  assert.equal(asset.duration, 1.2)
  assert.deepEqual(fs.readFileSync(path.join(api.dirOf(project), asset.file)), pcm)
  assert.deepEqual(fs.readFileSync(path.join(api.dirOf(project), '.sound', asset.id + '.dat')), dat)
  assert(!api.jobs[0].recipe.task)
  const visible = JSON.stringify([read(), api.queueView(), api.audit])
  for (const secret of [receiptId, '?test=opaque', 'sediment://', '.dat']) assert(!visible.includes(secret))
  // Simulate a crash after the project commit but before queue persistence.
  Object.assign(api.jobs[0], { state: 'running', result: undefined })
  api.recover()
  assert.equal(api.jobs[0].result, asset.id)
  assert.equal(api.jobs[0].state, 'done')
  assert.equal(read().assets.length, 1)
  await assert.rejects(call('recover_sound', { job }))
  assert.equal(requests.length, 1)
})

test('pending and restart recovery only ever retrieve the same receipt and cannot queue duplicates', async (t) => {
  const methods = []
  const { api, rights, read, run, call } = await fixture(t, async (tool, args) => {
    methods.push(tool)
    if (tool === 'sound.generate_audio') return receipt('pending', { poll_after_seconds: 1000 })
    assert.deepEqual(args, { task_id: receiptId })
    return complete(wavLink(), datLink())
  })
  await rights()
  t.mock.method(globalThis, 'fetch', download)
  const { job } = await call('generate_sound', brief)
  await run()
  const pending = api.jobs[0]
  assert.equal(pending.state, 'failed')
  assert(pending.sound.recoverable)
  assert(!JSON.stringify(api.queueView()).includes(receiptId))
  await call('recover_sound', { job })
  await assert.rejects(call('recover_sound', { job }))
  api.recover()
  assert(pending.sound.recoverable)
  assert.equal((await call('recover_sound', { job })).job, job)
  await run()
  assert.equal(pending.state, 'done', pending.message)
  assert.deepEqual(methods, ['sound.generate_audio', 'sound.get_audio_result'])
  assert.equal(read().assets.length, 1)
})

test('unconfirmed resumes once with original inputs, unknown checks once and pending honors the wait', async (t) => {
  const { api, context } = await fixture(t)
  const submissions = [],
    lookups = [],
    delays = []
  const result = await api.receiveSound(
    {
      generate: async (a) => {
        submissions.push(a)
        return receipt(submissions.length === 1 ? 'unconfirmed' : 'unknown')
      },
      result: async (id) => {
        lookups.push(id)
        return lookups.length === 1
          ? receipt('pending', { poll_after_seconds: 7 })
          : complete(wavLink(), datLink())
      },
    },
    { brief },
    { ...context(), wait: async (ms) => delays.push(ms) },
  )
  assert.deepEqual(submissions, [
    api.soundInput(brief),
    { ...api.soundInput(brief), retry_task_id: receiptId },
  ])
  assert.deepEqual(lookups, [receiptId, receiptId])
  assert.deepEqual(delays, [7000])
  assert(!result.pending && result.dat)
  assert.deepEqual(fs.readFileSync(result.wav), pcm)
  for (const status of [
    'failed',
    'cancelled',
    'moderation_blocked',
    'resource_exhausted',
    'duration_exceeded',
    'unconfirmed',
    'unknown',
  ]) {
    let submissions = 0,
      lookups = 0
    const respond = () => receipt(status)
    await assert.rejects(
      api.receiveSound(
        {
          generate: async () => {
            submissions++
            return respond()
          },
          result: async () => {
            lookups++
            return respond()
          },
        },
        { brief },
        context(),
      ),
    )
    assert.equal(submissions, status === 'unconfirmed' ? 2 : 1)
    assert.equal(lookups, status === 'unknown' ? 1 : 0)
  }
})

test('an invalid signed URL, a short write or mixed pair never silently becomes a verified pair', async (t) => {
  const { api, context } = await fixture(t)
  for (const url of [
    'http://127.0.0.1/private',
    'https://sdmnttest.oaiusercontent.com.example.org/a',
    'file:///local',
  ]) {
    const hostile = { ...wavLink(), _meta: { 'openai/downloadUrl': url } }
    const before = downloads.length
    await assert.rejects(
      api.receiveSound(
        { generate: async () => complete(hostile), result: async () => complete(hostile) },
        { brief },
        context(),
      ),
      /WAV/,
    )
    assert.equal(downloads.length, before)
  }
  let count = 0
  const missing = await api.receiveSound(
    {
      generate: async () => complete(wavLink(), link('dat', dat.length, 'sound-1.2s-000000000000')),
      result: async () => {
        count++
        return complete(wavLink())
      },
    },
    { brief },
    context(),
  )
  assert.equal(count, 1)
  assert(!missing.dat)
  const ctx = context()
  const bad = complete(link('wav', pcm.length + 1))
  await assert.rejects(
    api.receiveSound({ generate: async () => bad, result: async () => bad }, { brief }, ctx),
    /WAV/,
  )
  assert.deepEqual(fs.readdirSync(ctx.folder), [])
  const restored = await api.receiveSound(
    { generate: async () => complete(datLink()), result: async () => complete(wavLink()) },
    { brief },
    context(),
  )
  assert(restored.wav && restored.dat)
})

test('cancel or revoke during an in-flight Sound call aborts only local receipt handling', async (t) => {
  for (const action of ['cancel', 'revoke']) {
    let started
    const ready = new Promise((resolve) => {
      started = resolve
    })
    const { api, rights, call, read, run } = await fixture(t, async (tool, args, signal) => {
      started()
      return new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
      )
    })
    await rights()
    const { job } = await call('generate_sound', brief)
    const done = run()
    await ready
    if (action === 'cancel') api.cancel(job)
    else await rights(['read'])
    await done
    assert.equal(api.jobs[0].state, 'cancelled')
    assert.match(api.jobs[0].message, /可能仍在处理/)
    assert(!api.jobs[0].sound.recoverable)
    assert.equal(read().assets.length, 0)
  }
})

test('a disabled app, wrong account or writable session fails closed before discovery', async (t) => {
  const { api } = await fixture(t)
  for (const overrides of [
    { 'account/read': { account: { type: 'apiKey' } } },
    { 'config/read': { config: { features: { apps: false } } } },
    { 'config/read': { config: { apps: { connector_openai_audiogen: { enabled: false } } } } },
    { 'config/read': { config: { apps: { _default: { enabled: false } } } } },
    {
      'config/read': {
        config: { apps: { connector_openai_audiogen: { default_tools_approval_mode: 'writes' } } },
      },
    },
    {
      'config/read': {
        config: { apps: { connector_openai_audiogen: { tools: { generate_audio: { enabled: false } } } } },
      },
    },
    {
      'config/read': {
        config: {
          apps: {
            connector_openai_audiogen: { tools: { 'sound.generate_audio': { approval_mode: 'prompt' } } },
          },
        },
      },
    },
    { 'thread/start': { thread: { id: 'thread', ephemeral: true }, sandbox: { type: 'workspaceWrite' } } },
  ]) {
    const trace = []
    const rpc = async (m) => {
      trace.push(m)
      return (
        overrides[m] ?? { 'account/read': { account: { type: 'chatgpt' } }, 'config/read': { config: {} } }[m]
      )
    }
    await assert.rejects(
      api.connectSound('', rpc, new AbortController().signal),
      /ChatGPT|启用 Sound|只读|禁用|逐次确认/,
    )
    assert.equal(trace.at(-1), Object.keys(overrides)[0])
  }
})

test('a new candidate merges with intervening edits, without resubmitting or exposing remote errors', async (t) => {
  let started, finish
  const ready = new Promise((resolve) => {
    started = resolve
  })
  const blocked = new Promise((resolve) => {
    finish = resolve
  })
  const { api, rights, call, read, run } = await fixture(t, async () => {
    started()
    return blocked
  })
  await rights()
  t.mock.method(globalThis, 'fetch', download)
  await call('generate_sound', brief)
  const active = run()
  await ready
  await assert.rejects(call('generate_sound', brief), /排队/)
  const edited = structuredClone(read())
  edited.title = 'A concurrent edit'
  api.commit(edited)
  finish(complete(wavLink(), datLink()))
  await active
  assert.equal(read().title, edited.title)
  assert.equal(read().assets.length, 1)
  const ref = read().assets[0].id
  let calls = 0
  api.setRpc(async (method) => {
    calls++
    throw Error('private-transport-data')
  })
  await call('generate_sound', brief)
  await run()
  assert.equal(calls, 1)
  assert.equal(api.jobs[0].state, 'failed')
  assert(!api.jobs[0].sound.recoverable)
  assert(!JSON.stringify([api.queueView(), api.audit]).includes('private-transport-data'))
  assert.deepEqual(
    read().assets.map((a) => a.id),
    [ref],
  )
})

test('wrong task, invalid PCM or a duration mismatch cannot add a candidate', async (t) => {
  for (const response of [Buffer.alloc(pcm.length), pcm]) {
    const { api, rights, call, run, read } = await fixture(t, async () => complete(wavLink(), datLink()))
    await rights()
    const fetch = t.mock.method(
      globalThis,
      'fetch',
      async (url) => new Response(url.includes('/wav') ? response : dat),
    )
    await call('generate_sound', { ...brief, duration: 4 })
    await run()
    fetch.mock.restore()
    assert.equal(api.jobs[0].state, 'failed')
    assert.match(api.jobs[0].message, /无效|时长/)
    assert.equal(read().assets.length, 0)
  }
  const { api, context } = await fixture(t)
  await assert.rejects(
    api.receiveSound(
      {
        generate: async () => receipt('unknown'),
        result: async () => receipt('pending', { task_id: 'unexpected-id' }),
      },
      { brief },
      context(),
    ),
    /不同的任务/,
  )
})
