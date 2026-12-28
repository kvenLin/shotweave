import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { actionFixture } from './action-fixture.mjs'

// Entirely synthetic score, spoken brief and signal. This suite must never start
// an installed CLI, load a model or contact a user's local service.
const abc = [
  'X:1',
  'M:4/4',
  'L:1/8',
  'Q:1/4=120',
  'V: Vocal',
  'V: Ins',
  'K:Cm',
  '% verse',
  'V: Vocal',
  'C2 E2 G2 z2 |',
  'V: Ins',
  '"Cm"[CEG]8 |',
  '% chorus',
  'V: Vocal',
  'G2 C2- C2 z2 |',
  'V: Ins',
  'z8 |',
].join('\n')
const info = {
  busy: false,
  current: null,
  queued: [],
  running: [],
  readiness: 'ready',
  mode: 'live',
  audio_backend: 'pytorch',
  lm_backend: 'vllm',
  flash_precision: '8bit',
  loop_depth: 2,
}
const config = { backend: 'pytorch', 'lm-backend': 'vllm', 'loop-depth': '2' }

function codexDouble() {
  let notify
  const requests = [],
    answers = [{ title: '闹钟', lines: ['没睡醒', '再睡'] }]
  return {
    requests,
    answers,
    listen: (fn) => {
      notify = fn
    },
    writer: async (method, params) => {
      requests.push({ method, params })
      if (method === 'account/read') return { account: { type: 'chatgpt' } }
      if (method === 'config/read') return { config: { mcp_servers: { unknown: {} } } }
      if (method === 'thread/start')
        return {
          thread: { id: 'writer', ephemeral: true },
          sandbox: { type: 'readOnly' },
          modelProvider: 'openai',
        }
      assert.equal(method, 'turn/start')
      const id = randomUUID()
      const response = answers.shift()
      assert(response, 'unexpected additional attempt')
      notify({
        method: 'item/completed',
        params: {
          threadId: 'writer',
          turnId: id,
          item: {
            type: 'agentMessage',
            text: JSON.stringify({
              direction: { intent: '钟响后又睡着了', persona: '闹钟', caption: 'deadpan, crisp male lead' },
              ...response,
            }),
          },
        },
      })
      notify({ method: 'turn/completed', params: { threadId: 'writer', turn: { id, status: 'completed' } } })
      return { turn: { id } }
    },
  }
}

async function fixture(t, { silent = false } = {}) {
  const writer = codexDouble()
  const a = await actionFixture(t, { engine: 'managed', ace: 'disabled' }, writer)
  const { project } = await a.invoke('agent', 'create_project', { title: 'Private note', shots: [] })
  const read = () => a.findProject(project)
  const call = (name, args = {}, actor = 'agent') =>
    a.invoke(actor, name, { project, revision: read().rev, ...args })
  const permit = (rights = ['read', 'write', 'generate_music']) =>
    a.invoke('human', 'rights', { project, rights })
  const inbox = (await a.invoke('agent', 'get_project', { project })).inbox
  const filename = 'private-video.mp4'
  const ff = (...args) =>
    execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-y', ...args], { windowsHide: true })
  const tone = ['-f', 'lavfi', '-i', 'sine=frequency=111:duration=4']
  ff(
    '-f',
    'lavfi',
    '-i',
    'color=c=blue:size=160x90:rate=24:duration=4',
    ...(silent ? [] : tone),
    '-metadata',
    'title=private-song',
    '-c:v',
    'libx264',
    path.join(inbox, filename),
  )
  const wav = path.join(inbox, 'generated.wav')
  ff(...tone, '-ar', '48000', wav)
  const { id: source } = await call('attach_media', { filename })
  const service = { ready: true, abc, posts: [], wav: fs.readFileSync(wav) }
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert(url.startsWith('http://127.0.0.1:23765/api/'))
    assert.equal(options.redirect, 'error')
    const endpoint = url.split('/api/')[1]
    if (options.method === 'POST') service.posts.push(endpoint)
    const json = (v) => Response.json(v)
    if (endpoint === 'identity') service.probes = (service.probes ?? 0) + 1
    if (endpoint === 'identity') return json({ service: 'acemusic', version: '0.4.1' })
    if (endpoint === 'service/config') return json(config)
    if (endpoint === 'info') return json(info)
    if (endpoint === 'cover') service.coverChecks = (service.coverChecks ?? 0) + 1
    if (endpoint === 'cover') return json({ ready: service.ready, device: 'cuda' })
    if (endpoint === 'library/upload') {
      assert.equal(options.headers['X-Filename'], 'shotweave.wav')
      const b = options.body
      assert.equal(b.toString('ascii', 0, 4), 'RIFF')
      assert.equal(b.readUInt16LE(22), 1)
      assert.equal(b.readUInt32LE(24), 24000)
      assert(!b.includes('private-song'))
      service.onUpload?.()
      return json({ id: 'audio_1234' })
    }
    if (endpoint === 'sessions/audio_1234/score') return json({ abc: service.abc })
    if (endpoint === 'sessions') {
      service.submission = JSON.parse(options.body)
      return json({ id: 'song_1234' })
    }
    if (endpoint === 'sessions/song_1234/events?since=0&progress=1')
      return json({ events: [], status: 'complete' })
    if (endpoint === 'sessions/song_1234/wav') return new Response(service.wav)
    assert.fail('unexpected endpoint ' + endpoint)
  })
  const inspect = () => a.invoke('agent', 'inspect_music', { project, source })
  const run = async (mode, extra = {}) => {
    const ui = ['auto', 'draft'].includes(mode)
    const { job } = await call(
      ui ? 'codex_relyric' : 'relyric_music',
      { source, mode, ...extra },
      ui ? 'human' : 'agent',
    )
    a.cfg.paused = false
    try {
      await a.pump()
    } finally {
      a.cfg.paused = true
    }
    const [j] = await a.invoke('agent', 'list_jobs', { job })
    assert(!('recipe' in j))
    return j
  }
  return { a, writer, read, permit, project, call, source, run, inspect, service }
}

test('ABC vocal timing, ties, harmony exclusion, accents, LRC and non-cascading pronunciation', async (t) => {
  const a = await actionFixture(t)
  const guide = a.scanScore(abc, 4)
  assert.deepEqual(
    guide.slots.map((s) => [s.section, s.at, s.end, s.count]),
    [
      ['Verse', 0, 1.5, 3],
      ['Chorus', 2, 3.5, 2],
    ],
  )
  assert.equal(guide.slots[0].peak, 3)
  assert.deepEqual(guide.slots[0].leaps, [2, 3])
  assert.deepEqual(guide.slots[1].accents, [1, 2])
  assert.throws(() => a.scanScore('bad', 4), /曲谱/)
  const empty = a.scanScore(abc.replaceAll('V: Vocal', 'V: Ins'), 4)
  assert.equal(empty.basis, 'none')
  const timing = a.anchorsFromLrc('[ti:private]\n[00:00.000]小红花！\n[00:01.8]\n[00:02.50]散步', 4)
  assert.deepEqual(timing, [
    { at: 0, count: 3 },
    { at: 1.8, count: 0 },
    { at: 2.5, count: 2 },
  ])
  assert.equal(a.scanScore(abc, 4, timing).basis, 'timing')
  const padded =
    abc.replace('C2 E2 G2', 'z4 C2 E2 G2') + '\n% verse\nV: Vocal\nC2 E2 G2 z2 |\n% chorus\nG2 C4 z2 |'
  const calibrated = a.scanScore(
    padded,
    10,
    [0, 2, 4, 6].map((at) => ({ at, count: 3 })),
  )
  assert.equal(calibrated.scoreOffset, 1)
  assert.deepEqual(
    calibrated.slots.map((x) => x.section),
    ['Verse', 'Chorus', 'Verse', 'Chorus'],
  )
  const sheet = a.songSheets(guide, a.formatDraft(guide, '早安', ['没有课', '起床']))
  assert.equal(sheet['ARR-SPEC'].meta.tempo, 120)
  assert.deepEqual(sheet['LYR-SPEC'].prosody.sections[0].syllables, [3])
  assert.deepEqual(sheet['LYR-SPEC'].checks.computed.units, [3, 2])
  assert(!JSON.stringify(sheet).includes('V: Vocal'))
  assert.throws(() => a.anchorsFromLrc('无时间', 4), /LRC/)
  assert.throws(() => a.anchorsFromLrc('[00:01]甲\n[00:01]乙', 4), /LRC/)
  assert.throws(() => a.anchorsFromLrc('[00:04]超时', 4), /超出/)
  assert.throws(() => a.singAs('丫鬟', [{ word: '丫鬟', sing: '环' }]), /同字数/)
  assert.equal(
    a.singAs('[Verse]\n小丫鬟丫环', [
      { word: '丫鬟', sing: '丫环' },
      { word: '丫环', sing: '压环' },
    ]),
    '[Verse]\n小丫环压环',
  )
  assert.throws(() => a.suppliedDraft(guide, '空', '[Verse]'), /新词/)
  const d = a.suppliedDraft(guide, '歌', '[00:00.00]小丫鬟\n[00:02.00]回来')
  assert(d.timed.includes('[00:02.00]回来'))
  assert(!d.lyrics.includes('00:'))
})

test('Flash detection requires a known local signature, installation remains opt-in', async (t) => {
  const a = await actionFixture(t, { allowSetup: false, ace: 'disabled' })
  assert.equal(a.serviceState(config, info, '0.4.1').local, true)
  for (const bad of [{ ...config, model: 'other' }, { ...config, backend: 'remote' }, {}])
    assert.equal(a.serviceState(bad, info, '0.4.1').local, false)
  assert.equal(a.serviceState(config, info, 'new-version').local, false)
  await assert.rejects(a.invoke('agent', 'install_relyric', { confirm: true }), /安装/)
  await assert.rejects(a.invoke('human', 'install_relyric', { confirm: false }), /confirm/)
  assert.equal(a.jobs.length, 0)
  await a.invoke('human', 'install_relyric', { confirm: true })
  assert.deepEqual(a.jobs[0].recipe, { profile: 'sheetsage2' })
  assert.equal(a.jobs[0].state, 'queued')
})

test('Project guardrails, candidate isolation, local WAV, score reuse, timestamps and display diction', async (t) => {
  const { a, run, read, inspect, service, permit, source, call, project } = await fixture(t)
  await a.invoke('agent', 'inspect_music', { project })
  assert.equal(service.coverChecks, undefined)
  const [left, right] = await Promise.all([inspect(), inspect()])
  assert.equal(left.route.ready, false)
  assert.equal(right.ace.transcription.device, 'CUDA')
  assert.equal(service.coverChecks, 1)
  await assert.rejects(call('relyric_music', { source, mode: 'analyze' }), /未授权/)
  await permit()
  await assert.rejects(call('codex_relyric', { source, mode: 'auto', brief: 'x' }), /不支持/)
  await assert.rejects(call('relyric_music', { source, mode: 'auto', brief: 'x' }))
  await assert.rejects(call('relyric_music', { source, mode: 'analyze', score: abc }))
  await assert.rejects(call('relyric_music', { source, mode: 'sing' }), /新词/)
  await assert.rejects(call('relyric_music', { source: randomUUID(), mode: 'analyze' }), /素材|本项目/)
  await assert.rejects(
    call('relyric_music', { source, mode: 'sing', lyrics: '你好', anchors: [{ at: 5, count: 2 }] }),
    /原曲/,
  )
  await assert.rejects(
    call('relyric_music', { source, mode: 'sing', lyrics: '你好', diction: [{ word: '你好', sing: '你' }] }),
    /同字数/,
  )
  await assert.rejects(call('relyric_music', { source, mode: 'analyze', revision: read().rev - 1 }), /已更新/)
  const before = read().rev
  const result = await run('analyze')
  assert.equal(result.state, 'done', result.message)
  assert.equal(read().rev, before)
  assert(!result.result)
  assert.equal(read().assets.length, 1)
  const check = await inspect()
  assert.equal(check.relyric.guide.slots.length, 2)
  assert(!JSON.stringify(check).includes('V: Vocal'))
  assert.deepEqual(service.posts, ['library/upload', 'sessions/audio_1234/score'])
  service.ready = false
  assert.equal((await inspect()).route.ready, true)
  const job = await run('sing', {
    name: '测试',
    lyrics: '小丫鬟\n回来',
    diction: [{ word: '丫鬟', sing: '丫环' }],
  })
  assert.equal(job.state, 'done', job.message)
  assert.deepEqual(service.posts, ['library/upload', 'sessions/audio_1234/score', 'sessions'])
  assert.equal(service.submission.score, abc)
  assert(service.submission.lyrics.includes('丫环'))
  assert(!service.submission.lyrics.includes('丫鬟'))
  const song = read().assets.find((a) => a.id === job.result)
  assert.equal(song.review, 'pending')
  assert.equal(song.parent, source)
  assert(song.ace.lyrics.includes('丫鬟'))
  assert(!JSON.stringify(song).includes('V: Vocal'))
  assert.equal(read().music, '')
  assert(!read().mv)
  assert(!fs.existsSync(path.join(a.cfg.cache, 'jobs', result.id, 'source.wav')))
  await call('edit_music', { master: song.id })
  assert(read().mv.lyrics.includes('[00:00.000]小丫鬟'))
  assert.equal(a.findProject(project).music, job.result)
})

test('Workbench auto uses only timing and a brief, corrects a draft once and saves the result', async (t) => {
  const { writer, inspect, source, service, read, run } = await fixture(t)
  writer.answers.unshift({ title: '闹钟', lines: ['起床', '再睡'] })
  const anchors = [
    { at: 0, count: 3 },
    { at: 2, count: 2 },
  ]
  const brief = '闹钟自述'
  const job = await run('auto', { brief, anchors })
  assert.equal(job.state, 'done', job.message)
  assert.equal(job.music.operation, 'auto')
  assert.equal(job.music.phraseCount, 2)
  assert.equal(read().assets.find((a) => a.id === job.result).ace.relyric.writer, 'codex')
  const turns = writer.requests.filter((r) => r.method === 'turn/start')
  assert.equal(turns.length, 2)
  assert(turns[1].params.input[0].text.includes('mismatch'))
  const input = JSON.parse(turns[0].params.input[0].text)
  assert.equal(input.brief, brief)
  assert.equal(input.basis, 'timing')
  assert(!/private|V: Vocal|abc|lyrics|\.mp4/i.test(JSON.stringify(input)))
  assert(!JSON.stringify(input).includes(source))
  const thread = writer.requests.find((r) => r.method === 'thread/start').params
  assert.equal(thread.sandbox, 'read-only')
  assert.equal(thread.ephemeral, true)
  assert.equal(thread.config.mcp_servers.unknown.enabled, false)
  assert(!JSON.stringify(service.submission).includes(brief))
  assert.equal(service.submission.caption, 'deadpan, crisp male lead')
  const evidence = (await inspect()).relyric
  assert.equal(evidence.draftGuide.basis, 'timing')
  const saved = evidence.draft
  assert.deepEqual(saved.anchors, anchors)
  assert.deepEqual(saved.warnings, [])
  assert(saved.lyrics.includes('没睡醒'))
  assert.equal(read().music, '')
})

test('Rewriting a cached draft uses no GPU, reports no stale source and drops the brief after completion', async (t) => {
  const { a, service, run, permit, read, inspect } = await fixture(t)
  await permit()
  assert.equal((await run('analyze')).state, 'done')
  const uploads = service.posts.length
  const probes = service.probes
  const rev = read().rev
  const job = await run('draft', { brief: 'private user direction' })
  assert.equal(job.state, 'done', job.message)
  assert.equal(service.posts.length, uploads)
  assert.equal(service.probes, probes)
  assert.equal(job.result, undefined)
  assert.equal(read().rev, rev)
  assert(!JSON.stringify(a.jobs).includes('private user direction'))
  assert((await inspect()).relyric.draft.lyrics.includes('没睡醒'))
})

test('No speculative retries or uploads with silent video, missing setup, cancellation, invalid score or changed source', async (t) => {
  const silent = await fixture(t, { silent: true })
  await silent.permit()
  assert.match((await silent.run('analyze')).message, /音轨/)
  assert.equal(silent.service.posts.length, 0)
  const f = await fixture(t)
  await f.permit()
  f.service.ready = false
  assert.equal((await f.inspect()).route.ready, false)
  assert.match((await f.run('analyze')).message, /安装/)
  assert.equal(f.service.posts.length, 0)
  f.service.ready = true
  const queued = await f.call('relyric_music', { source: f.source, mode: 'analyze' })
  f.a.cancel(queued.job)
  assert.equal(f.service.posts.length, 0)
  f.service.abc = 'invalid'
  assert.equal((await f.run('auto', { brief: '测试' })).state, 'failed')
  assert.deepEqual(f.service.posts, ['library/upload', 'sessions/audio_1234/score'])
  assert.equal(f.writer.requests.length, 0)
  assert(!f.service.submission)
  f.service.abc = abc
  f.service.onUpload = () => {
    f.read().assets[0].archived = true
  }
  assert.equal((await f.run('analyze')).state, 'failed')
  assert.equal(f.service.posts.length, 3)
  assert.equal(f.read().assets.length, 1)
})
