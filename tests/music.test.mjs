import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { actionFixture } from './action-fixture.mjs'

// Use isolated projects, synthetic signals and a native-service double. No model or API account.
async function fixture(t) {
  const api = await actionFixture(t, { ace: 'disabled', engine: 'managed' })
  const { project } = await api.invoke('agent', 'create_project', { title: '分段验收', shots: [] })
  const read = () => api.findProject(project)
  const call = (name, args = {}, actor = 'agent') =>
    api.invoke(actor, name, { project, revision: read().rev, ...args })
  const ui = (name, args = {}) => call(name, args, 'human')
  const approve = (args = {}) => ui('review', { ...args, decision: 'approved' })
  const inbox = (await api.invoke('agent', 'get_project', { project })).inbox
  return { api, project, read, call, ui, approve, inbox }
}
const controller = () => {
  const stop = new AbortController()
  return { signal: stop.signal, report: () => {}, cancel: () => stop.abort() }
}
const song = {
  caption: 'An original soft sound study',
  lyrics: '[Verse]\n一阵风',
  duration: 4,
  seed: 44,
  bpm: 120,
}
function asset(p, kind = 'audio', duration = 8) {
  const a = {
    kind,
    duration,
    id: randomUUID(),
    name: '信号',
    file: 'media/example.wav',
    review: 'pending',
    note: '',
  }
  p.assets.push(a)
  return a.id
}

test('MCP requires explicit music and read grants, refuses stale or foreign inputs and rechecks at dispatch', async (t) => {
  const { api, project, read, call } = await fixture(t)
  const save = (rights) => api.invoke('human', 'rights', { project, rights })
  assert(!read().rights.includes('generate_music'))
  await assert.rejects(call('generate_music', song), /本地音乐生成/)
  await save(['generate_music'])
  await assert.rejects(call('generate_music', song), /读取/)
  await save(['read', 'generate_music'])
  await assert.rejects(call('edit_music', { master: randomUUID() }), /编辑/)
  await assert.rejects(api.invoke('agent', 'generate_music', { project, ...song }), /revision/)
  for (const bad of [
    { duration: 601 },
    { seed: -1 },
    { bpm: 999 },
    { host: 'localhost' },
    { model: 'online' },
    { api_key: 'unused' },
    { out: 'other' },
    { concurrency: 2 },
    { revision: read().rev + 1 },
  ]) {
    await assert.rejects(call('generate_music', { ...song, ...bad }))
  }
  const { job } = await call('generate_music', song)
  await assert.rejects(call('generate_music', song), /排队/)
  const [view] = await api.invoke('agent', 'list_jobs', { job })
  assert.equal(view.action, 'music')
  assert.equal(view.recipe, undefined)
  assert(!JSON.stringify(view).includes(song.caption))
  await save(['read', 'write', 'generate_video', 'generate_image'])
  api.cfg.paused = false
  await api.pump()
  api.cfg.paused = true
  assert.equal(api.jobs[0].state, 'failed')
  assert.match(api.jobs[0].message, /撤销/)
  assert.equal(read().assets.length, 0)
  await assert.rejects(api.invoke('human', 'retry_job', { job }), /重新确认/)
})

test('Beat estimation, LRC interpolation, repeated anchors, section labels and frame-accurate plans', async (t) => {
  const { api: a, read } = await fixture(t)
  const pcm = Buffer.alloc(8 * 4000 * 2)
  assert.equal(a.estimateBeat(pcm), null)
  for (let i = 2000; i < pcm.length; i += 4000) pcm.writeInt16LE(18000, i)
  const estimate = a.estimateBeat(pcm)
  assert.equal(estimate.bpm, 120)
  assert.equal(estimate.offset, 0.25)
  assert.equal(a.estimateBeat(pcm.subarray(0, 16000)), null)
  assert.deepEqual(
    a
      .lyricLines('[ar:local]\n[Verse]\n起\n[00:02]承\n转\n[00:06.00]合', 8)
      .map((l) => [l.at, l.text, l.label]),
    [
      [0, '起', 'Verse'],
      [2, '承', 'Verse'],
      [4, '转', 'Verse'],
      [6, '合', 'Verse'],
    ],
  )
  assert.deepEqual(
    a.lyricLines('[00:04.01][00:01.000]回声', 6).map((l) => l.at),
    [1, 4.01],
  )
  const lrc = a.writeLrc('[Verse]\n[00:01.250]风\n云\n[Chorus]\n[01:00.125]雨', 65)
  assert.equal(lrc, '[Verse]\n[00:01.250]风\n[00:30.687]云\n[Chorus]\n[01:00.125]雨')
  assert.equal(a.writeLrc(lrc, 65), lrc)
  for (const words of ['[00:08.001]迟', '[00:60.002]错', '[00:05]后\n乱序\n[00:03]前'])
    assert.throws(() => a.lyricLines(words, 8))
  const p = structuredClone(read())
  const master = asset(p, 'audio', 197.123)
  a.editMusic(p, { master, bpm: 113.7, offset: 0.17, beats: 7, visual: 'A path at daybreak.' })
  const plan = a.planMusic(p)
  assert.equal(plan.start, 0)
  assert.equal(plan.end, Math.ceil(197.123 * 24))
  assert.equal(plan.shots.at(-1).end, plan.end)
  for (const [i, s] of plan.shots.entries()) {
    assert.equal(s.start, i ? plan.shots[i - 1].end : 0)
    assert(s.seconds >= 2 && s.seconds <= 15)
    if (i < plan.shots.length - 1) assert.equal(s.end, Math.round((0.17 + ((i + 1) * 7 * 60) / 113.7) * 24))
    if (s.cue) assert(s.cue.frame > 0 && s.cue.frame < s.end - s.start)
    assert.match(s.english, /A path/)
  }
  a.editMusic(p, {
    split: 'sections',
    sections: [
      { at: 0, label: '序' },
      { at: 17, label: '桥', english: 'A train crosses a bridge.' },
    ],
  })
  const parts = a.planMusic(p).shots
  assert(parts.every((s) => s.end - s.start <= 360))
  assert.match(parts.find((s) => s.start === 408).english, /train/)
  assert.equal(parts.at(-1).end, plan.end)
  a.editMusic(p, {
    split: 'lyrics',
    sections: [],
    lyrics: '[Verse]\n[00:00]云\n[00:01.25]江\n[Chorus]\n[00:04]潮',
  })
  const lyrics = a.planMusic(p).shots
  assert.deepEqual(
    lyrics.slice(0, 2).map((s) => [s.start, s.end, s.lyric]),
    [
      [0, 30, '云'],
      [30, 96, '江'],
    ],
  )
  assert.equal(lyrics[2].section, 'Chorus')
})

test('Project music is reversible, protects reviewed sources and cannot bypass human approvals', async (t) => {
  const { api: a, project, read, call, ui, approve } = await fixture(t)
  const legacy = asset(read()),
    master = asset(read()),
    layer = asset(read(), 'audio', 3),
    image = asset(read(), 'image', 0)
  a.commit(read())
  await call('edit_project', { music: legacy, musicGain: 0.25 })
  const track = { asset: layer, gain: 0.3, at: 1.5, muted: false }
  await call('edit_music', { master, tracks: [track], lyrics: '[00:00]上游\n[00:04]下游', guide: true })
  assert.equal(read().musicGain, 0.9)
  assert.equal(read().mv.sourceGain, 0)
  assert.deepEqual(read().mv.previous, { music: legacy, gain: 0.25 })
  await assert.rejects(call('edit_project', { music: legacy }), /主音轨/)
  await assert.rejects(call('create_mv_shots'), /人工确认/)
  await assert.rejects(call('review', { asset: master, decision: 'approved' }), /不支持/)
  await assert.rejects(call('leave_mv'), /不支持/)
  for (const id of [master, legacy, layer])
    await assert.rejects(ui('manage_asset', { asset: id, archived: true }))
  const version = read().rev
  for (const edit of [
    { master: image },
    { gain: 0 },
    { bpm: 0 },
    { offset: 8 },
    { lyrics: '[00:12.00]迟' },
    {
      sections: [
        { at: 3, label: '甲' },
        { at: 3.001, label: '乙' },
      ],
    },
    { sections: [{ at: 5, label: '甲', english: '| invalid' }] },
    { tracks: [track, track] },
    { tracks: [{ ...track, asset: master }] },
    { tracks: [{ ...track, at: 8 }] },
    { tracks: [{ ...track, asset: randomUUID() }] },
    { previous: { music: '', gain: 1 } },
  ])
    await assert.rejects(call('edit_music', edit))
  assert.equal(read().rev, version)
  assert(a.blocks(read()).some((s) => s.includes('附加音轨')))
  await call('edit_music', { tracks: [{ ...track, muted: true }] })
  assert(!a.blocks(read()).some((s) => s.includes('附加音轨')))
  await approve({ asset: master })
  await assert.rejects(call('create_mv_shots', { mode: 'frames' }), /图片/)
  const { shots } = await call('create_mv_shots', { mode: 'reference', image })
  assert.equal(shots.length, 2)
  assert.equal(read().scriptReview, 'pending')
  assert.equal(read().shots[0].mode, 'reference')
  assert.deepEqual(read().shots[0].refs, [image])
  assert.equal(read().shots[1].mv.lyric, '下游')
  assert.equal(read().shots[1].dialogue, '')
  assert.equal(a.sequenceFrames(read().shots), 192)
  await assert.rejects(call('create_mv_shots'), /已有画面/)
  await call('edit_shot', { shot: shots[1], values: { title: '自定义画面' } })
  assert.equal(read().shots[1].title, '自定义画面')
  const before = structuredClone(read().shots)
  await ui('leave_mv')
  assert.equal(read().music, legacy)
  assert.equal(read().musicGain, 0.25)
  assert(!read().mv)
  assert.deepEqual(read().shots, before)
  a.switchData()
  assert.equal(a.findProject(project).music, legacy)
  assert(!a.findProject(project).mv)
})

test('H3 preview follows rearranged cuts, requires reviewed guides and blocks conflicting generation options', async (t) => {
  const { api: a, call, read, approve, ui, inbox } = await fixture(t)
  fs.writeFileSync(
    path.join(inbox, 'test.wav'),
    signal(6, () => 300),
  )
  const { id: master } = await call('attach_media', { filename: 'test.wav' })
  await approve({ asset: master })
  await call('edit_music', { master, guide: true, beats: 8 })
  const {
    shots: [first, last],
  } = await call('create_mv_shots')
  const args = { shot: last, quality: 'draft' }
  const preview = await call('inspect_prompt', args)
  assert.deepEqual(preview.video.music, { master, start: 96, end: 144, guide: true, lipSync: false })
  assert.equal(preview.video.frames, 56)
  await assert.rejects(call('generate_shot', { ...args, kind: 'video' }), /预览音乐/)
  await assert.rejects(call('inspect_prompt', { ...args, inference: { latent: true } }))
  const { job } = await call('generate_shot', { ...args, expectedPrompt: preview.prompt, kind: 'video' })
  await call('arrange_shots', { order: [last, first] })
  await a.invoke('agent', 'cancel_job', { job })
  await assert.rejects(a.invoke('human', 'retry_job', { job }), /重新核对/)
  assert.equal((await call('inspect_prompt', args)).video.music.start, 0)
  await call('edit_shot', { shot: last, values: { dialogue: '路人：早。' } })
  await assert.rejects(call('inspect_prompt', args), /对白/)
  await call('edit_shot', { shot: last, values: { dialogue: '' } })
  a.cfg.engine = 'mcp'
  await assert.rejects(call('inspect_prompt', args), /桥接/)
  a.cfg.engine = 'managed'
  await ui('review', { asset: master, decision: 'pending' })
  await assert.rejects(call('inspect_prompt', args), /人工确认/)
  await call('edit_music', { guide: false })
  const original = await call('inspect_prompt', args)
  assert.equal(original.video.music.guide, false)
  const shot = read().shots[0]
  const root = asset(read(), 'video', 3),
    enhanced = asset(read(), 'video', 3)
  read().assets.find((a) => a.id === root).generation = { music: preview.video.music }
  read().assets.find((a) => a.id === enhanced).parent = root
  a.choose(read(), shot, enhanced)
  assert.equal(shot.trimOut, 2)
  read().mv.sourceGain = 0.8
  assert.equal(a.sourceLevel(read(), shot), 0)
  shot.take = asset(read(), 'video', 2)
  assert.equal(a.sourceLevel(read(), shot), 0.8)
})

// Distinct stationary test signals make resets, double mixing and clip leakage measurable.
function signal(seconds, tone) {
  const hz = 48000
  const out = Buffer.alloc(44 + seconds * hz * 4)
  out.write('RIFF')
  out.writeUInt32LE(out.length - 8, 4)
  out.write('WAVEfmt ', 8)
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(2, 22)
  out.writeUInt32LE(hz, 24)
  out.writeUInt32LE(hz * 4, 28)
  out.writeUInt16LE(4, 32)
  out.writeUInt16LE(16, 34)
  out.write('data', 36)
  out.writeUInt32LE(out.length - 44, 40)
  for (let i = 0; i < hz * seconds; i++) {
    const time = i / hz
    const sample = Math.round(5000 * Math.sin(2 * Math.PI * tone(time) * time))
    out.writeInt16LE(sample, 44 + 4 * i)
    out.writeInt16LE(sample, 46 + 4 * i)
  }
  return out
}

function mockService(t) {
  const record = {
    config: { model: 'flash', out: 'some-other-library' },
    info: {
      busy: false,
      current: null,
      running: [],
      queued: [],
      readiness: 'ready',
      audio_backend: 'pytorch',
      lm_backend: 'vllm',
    },
    service: 'acemusic',
    calls: [],
    id: 'local_session_01',
    batch: {
      status: 'complete',
      events: [
        { event: 'metadata', metadata: { bpm: 98 } },
        { event: 'status', seed: 434 },
      ],
    },
    wav: signal(4, () => 220),
  }
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert(url.startsWith('http://127.0.0.1:23765/api/'))
    assert.equal(options.redirect, 'error')
    const endpoint = url.split('/api/')[1]
    const post = options.method === 'POST'
    record.calls.push({ endpoint, post, body: post ? JSON.parse(options.body) : undefined })
    if (endpoint === 'identity') return Response.json({ service: record.service })
    if (endpoint === 'service/config') return Response.json(record.config)
    if (endpoint === 'info') return Response.json(record.info)
    if (endpoint === 'sessions' && post) return Response.json({ id: record.id })
    if (endpoint === 'sessions/' + record.id + '/events?since=0&progress=1')
      return Response.json(record.batch)
    if (endpoint === 'sessions/' + record.id + '/wav') return new Response(record.wav)
    if (endpoint === 'sessions/' + record.id + '/stop' && post) return Response.json({ ok: true })
    assert.fail('Unexpected endpoint ' + endpoint)
  })
  return record
}

test('Native queue double receives one local Flash request, returns a pending WAV without switching the master or stopping an external service', async (t) => {
  const { api: a, read, call, project } = await fixture(t)
  const service = mockService(t)
  await a.invoke('human', 'rights', { project, rights: ['read', 'write', 'generate_music'] })
  const { job } = await call('generate_music', { ...song, name: '主版本' })
  a.cfg.paused = false
  await a.pump()
  a.cfg.paused = true
  const [result] = await a.invoke('agent', 'list_jobs', { job })
  assert.equal(result.state, 'done', result.message)
  assert.equal(result.music.session, service.id)
  assert.equal(result.music.bpm, 98)
  assert.equal(result.music.seconds, 4)
  assert.equal(result.music.released, undefined)
  assert.deepEqual(
    service.calls.filter((c) => c.post),
    [{ endpoint: 'sessions', post: true, body: { ...song, max_duration: 4, concurrency: 1 } }],
  )
  const candidate = read().assets.find((a) => a.id === result.result)
  assert.equal(candidate.kind, 'audio')
  assert.equal(candidate.name, 'ACE · 主版本')
  assert.equal(candidate.review, 'pending')
  assert.equal(candidate.ace.seed, 434)
  assert.equal(candidate.ace.model, 'flash')
  assert.equal(read().music, '')
  assert.equal(read().mv, undefined)
  assert(!fs.existsSync(path.join(a.cfg.cache, 'jobs', job, 'original.wav')))
  await call('edit_music', { master: candidate.id })
  assert.equal(read().mv.lyrics, song.lyrics)
  assert.equal(read().mv.bpm, 98)
  await assert.rejects(call('create_mv_shots'), /人工确认/)
  const inspected = await a.invoke('agent', 'inspect_music', { project })
  assert.equal(inspected.ace.service.managed, false)
  assert.equal(inspected.ace.service.local, true)
  assert.equal(inspected.plan.end, 96)
})

test('Busy ACE and other workspaces block H3. Malformed state, foreign service, remote model and revoked access never submit', async (t) => {
  const { api: a } = await fixture(t)
  const s = mockService(t)
  const check = () => a.serviceState(s.config, s.info)
  assert.equal(check().busy, false)
  for (const update of [
    { busy: true },
    { current: 'other' },
    { running: ['other'] },
    { queued: ['other'] },
  ]) {
    assert.equal(a.serviceState(s.config, { ...s.info, ...update }).busy, true)
  }
  assert.throws(() => a.serviceState(s.config, { busy: false }), /状态格式/)
  const ctx = controller()
  await assert.rejects(a.reserveGenerator(ctx, false), /外部 ACE/)
  const unlock = await a.reserveGenerator(ctx, true)
  try {
    assert.equal(await a.gpuLease(), null)
    const next = controller()
    next.report = (_, msg) => {
      assert.match(msg, /工作区/)
      next.cancel()
    }
    await assert.rejects(a.reserveGenerator(next, false), { name: 'AbortError' })
  } finally {
    unlock()
  }
  s.info.queued = ['other']
  const busy = controller()
  busy.report = (_, msg) => {
    if (msg.includes('已有 ACE')) busy.cancel()
  }
  await assert.rejects(a.reserveGenerator(busy, false), { name: 'AbortError' })
  s.info.queued = []
  const attempt = (authorize = () => {}) => a.composeMusic(song, a.home, ctx, () => {}, authorize)
  s.service = 'wrong service'
  await assert.rejects(attempt(), /并非 ACE/)
  s.service = 'acemusic'
  s.config.model = 'acemusic-api'
  await assert.rejects(attempt(), /本机 ACE/)
  s.config.model = 'flash'
  s.info.lm_backend = 'api'
  await assert.rejects(attempt(), /本机 ACE/)
  s.info.lm_backend = 'vllm'
  await assert.rejects(
    attempt(() => {
      throw Error('撤销')
    }),
    /撤销/,
  )
  assert(!s.calls.some((c) => c.post))
})

test('Native cancellation targets only its own session, and unexpected events cannot cause resubmission', async (t) => {
  const { api: a } = await fixture(t)
  const service = mockService(t)
  const ctx = controller()
  await assert.rejects(
    a.composeMusic(
      song,
      a.home,
      ctx,
      (fields) => {
        if (fields.session) ctx.cancel()
      },
      () => {},
    ),
    { name: 'AbortError' },
  )
  assert.deepEqual(
    service.calls.filter((c) => c.post).map((c) => c.endpoint),
    ['sessions', 'sessions/' + service.id + '/stop'],
  )
  service.calls = []
  service.batch = { events: null, status: 'running' }
  await assert.rejects(
    a.composeMusic(
      song,
      a.home,
      controller(),
      () => {},
      () => {},
    ),
    /事件格式/,
  )
  assert.deepEqual(
    service.calls.filter((c) => c.post).map((c) => c.endpoint),
    ['sessions'],
  )
  assert(!fs.existsSync(path.join(a.home, 'original.wav')))
})

const run = (bin, args) => execFileSync(bin, args, { windowsHide: true, maxBuffer: 8 * 1024 * 1024 })
function decode(file) {
  const raw = run('ffmpeg', [
    '-v',
    'error',
    '-i',
    file,
    '-vn',
    '-af',
    'pan=mono|c0=c0',
    '-ar',
    '48000',
    '-f',
    'f32le',
    'pipe:1',
  ])
  return new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4)
}
function amount(pcm, hz, start, end) {
  const first = Math.round(start * 48000),
    last = Math.round(end * 48000)
  let real = 0,
    imag = 0
  for (let i = first; i < last; i++) {
    const rad = (2 * Math.PI * hz * i) / 48000
    real += pcm[i] * Math.cos(rad)
    imag += pcm[i] * Math.sin(rad)
  }
  return (((2 * Math.hypot(real, imag)) / (last - first)) * 32768) / 5000
}
test('Real FFmpeg mux keeps one 48 kHz master across cuts with sample-accurate delayed layers, muted guides and no H3 padding', async (t) => {
  const { api: a, call, read, approve, inbox } = await fixture(t)
  const put = async (name, bytes) => {
    fs.writeFileSync(path.join(inbox, name), bytes)
    const { id } = await call('attach_media', { filename: name })
    await approve({ asset: id })
    return id
  }
  const original = signal(4, (time) => (time < 1 ? 220 : 320))
  const master = await put('main.wav', original)
  const wave = await a.invoke('human', 'music_wave', { project: read().id, asset: master })
  assert.equal(wave.length, 2048)
  assert(wave.every((v) => Number.isInteger(v) && v > 0 && v <= 255))
  await assert.rejects(a.invoke('agent', 'music_wave', { project: read().id, asset: master }), /不支持/)
  const extra = await put(
    'layer.wav',
    signal(1.75, () => 680),
  )
  const muted = await put(
    'muted.wav',
    signal(4, () => 1240),
  )
  await call('edit_music', {
    master,
    bpm: 120,
    beats: 4,
    gain: 0.65,
    tracks: [
      { asset: extra, at: 1.25, gain: 0.35, muted: false },
      { asset: muted, at: 0, gain: 1, muted: true },
    ],
  })
  const { shots } = await call('create_mv_shots')
  assert.equal(shots.length, 2)
  fs.writeFileSync(
    path.join(inbox, 'camera.wav'),
    signal(3, () => 940),
  )
  for (const [i, shot] of shots.entries()) {
    const filename = 'clip-' + i + '.mp4'
    run('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=' + (i ? 'red' : 'blue') + ':s=320x180:r=24',
      '-i',
      path.join(inbox, 'camera.wav'),
      '-t',
      '2.333333',
      '-c:v',
      'libx264',
      '-c:a',
      'aac',
      path.join(inbox, filename),
    ])
    await call('attach_media', { filename, shot })
    assert.equal(read().shots[i].trimOut, 2)
    await approve({ shot })
  }
  await approve()
  const p = read()
  assert.deepEqual(a.blocks(p), [])
  const work = () => fs.mkdtempSync(path.join(a.home, 'render-'))
  const guide = await a.prepareMusicGuide(path.join(inbox, 'main.wav'), 48, 56, work(), controller())
  const sliced = decode(guide)
  assert.equal(sliced.length, 56 * 2000)
  assert(Math.abs(amount(sliced, 320, 0, 2) - 1) < 0.002)
  assert(sliced.subarray(2 * 48000).every((x) => x === 0))
  const result = await a.render(p, 180, work(), controller())
  const info = await a.inspect(result.path)
  assert.equal(info.frames, 96)
  assert.equal(info.audioDuration, 4)
  const streams = JSON.parse(
    run('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', result.path]),
  ).streams
  assert.deepEqual(
    streams.map((s) => s.codec_type),
    ['video', 'audio'],
  )
  assert.equal(streams[1].sample_rate, '48000')
  assert.equal(+streams[1].start_time, 0)
  const sound = decode(result.path)
  const level = (frequency, from, to, expected) => {
    const value = amount(sound, frequency, from, to)
    assert(
      Math.abs(value - expected) < 0.02,
      frequency + ' Hz at ' + from + 's: ' + value + ' expected ' + expected,
    )
  }
  level(220, 0.1, 0.9, 0.65)
  level(220, 2.1, 2.9, 0)
  level(320, 1.9, 2.1, 0.65)
  level(320, 3.1, 3.9, 0.65)
  level(680, 0.25, 1.25, 0)
  level(680, 1.25, 3, 0.35)
  level(680, 3, 4, 0)
  level(940, 0, 4, 0)
  level(1240, 0, 4, 0)
  const source = p.assets.find((v) => v.id === p.shots[0].take)
  source.generation = { music: { guide: true } }
  p.mv.sourceGain = 0.5
  const optIn = decode((await a.render(p, 180, work(), controller())).path)
  assert(amount(optIn, 940, 0.1, 1.9) < 0.01)
  assert(amount(optIn, 940, 2.1, 3.9) > 0.35)
  assert.deepEqual(fs.readFileSync(path.join(inbox, 'main.wav')), original)
  p.shots[1].trimOut += 1 / 24
  assert(a.blocks(p).some((s) => s.includes('画面长于主音乐')))
})

test('16 GB GPU admission holds 14 GiB free and a busy or malformed device never passes', async (t) => {
  const { api: a } = await fixture(t)
  const gpu = { total: 16303, used: 0, load: 0 }
  assert(a.gpuIdle(gpu))
  assert(a.gpuIdle({ ...gpu, used: 1967, load: 34 }))
  assert(!a.gpuIdle({ ...gpu, used: 1968 }))
  assert(!a.gpuIdle({ ...gpu, load: 35 }))
  assert(!a.gpuIdle({ ...gpu, used: 13509 }))
  assert(!a.gpuIdle({ ...gpu, used: 13588 }))
  assert(!a.gpuIdle({ ...gpu, used: -1 }))
  assert(!a.gpuIdle({ ...gpu, load: NaN }))
  assert(!a.gpuIdle({ ...gpu, total: 0 }))
  assert(a.gpuIdle({ ...gpu, total: 12288, used: 1000 }))
  assert(!a.gpuIdle({ ...gpu, total: 12288, used: 2600 }))
})

test('One-hour timelines stay editable after the shot cap, preserve existing shots and do not accumulate padding', async (t) => {
  const { api: a, call, project, read, approve } = await fixture(t)
  const master = asset(read(), 'audio', 3600)
  const tooLong = asset(read(), 'audio', 3600.1)
  a.commit(read())
  mockService(t)
  await assert.rejects(call('edit_music', { master: tooLong }), /60 分钟/)
  await call('edit_music', { master, split: 'beats', bpm: 120, beats: 8 })
  await approve({ asset: master })
  const info = await a.invoke('agent', 'inspect_music', { project })
  assert.equal(info.master, master)
  assert.match(info.planError, /360 镜/)
  assert.equal(info.timeline.bpm, 120)
  assert.equal(info.ace.service.ready, true)
  await assert.rejects(call('create_mv_shots'), /360 镜/)
  assert.equal(read().shots.length, 0)
  await call('add_shot', { values: { title: '保留的片头', seconds: 10 } })
  const intro = structuredClone(read().shots[0])
  await call('edit_music', { beats: 24 })
  const advanced = a.planMusic(read())
  assert.equal(advanced.start, 240)
  assert.equal(advanced.shots[0].start, 240)
  assert.equal(advanced.shots.at(-1).end, 86400)
  const { shots } = await call('create_mv_shots')
  assert.equal(shots.length, advanced.shots.length)
  assert.deepEqual(read().shots[0], intro)
  assert.equal(a.sequenceFrames(read().shots), 86400)
})

test('Local lyric motifs, section overrides and spoken text stay separate in the editable shot plan', async (t) => {
  const { api: a, read } = await fixture(t)
  const p = structuredClone(read())
  const master = asset(p, 'audio', 16)
  a.editMusic(p, {
    master,
    lyrics: '[Verse]\n[00:00]列车经过\n[Chorus]\n[00:04]海浪扬起\n[00:08]花瓣飘过',
    sections: [{ at: 12, label: '间奏', english: 'A distant lighthouse flashes.' }],
    beats: 8,
  })
  const { shots } = a.planMusic(p)
  assert.match(shots[0].english, /train/i)
  assert.match(shots[1].english, /wave/i)
  assert.match(shots[2].english, /petals/i)
  assert.match(shots[3].english, /lighthouse/i)
  assert.equal(shots[3].lyric, '')
  assert(shots.every((s) => !/[\u3400-\u9fff]/.test(s.english)))
  a.editMusic(p, { visual: 'A small kite flies above a ridge.' })
  const edited = a.planMusic(p)
  assert(edited.shots.slice(0, 3).every((s) => s.english.startsWith('A small kite')))
  assert.match(edited.shots[3].english, /lighthouse/i)
})

test('Service ownership does not follow a matching directory and revocation while waiting prevents submission', async (t) => {
  const { api: a } = await fixture(t)
  const service = mockService(t)
  service.config.out = path.join(a.home, 'ace-library')
  assert.equal((await a.inspectAce()).service.managed, false)
  await assert.rejects(a.reserveGenerator(controller(), false), /外部 ACE/)
  service.info.readiness = 'unknown'
  const invalid = await a.inspectAce()
  assert.match(invalid.error, /状态格式/)
  service.info.readiness = 'ready'
  service.info.running = ['existing']
  const before = service.calls.length
  await assert.rejects(
    a.reserveGenerator(controller(), true, () => {
      throw Error('权限已撤销')
    }),
    /权限已撤销/,
  )
  assert.equal(service.calls.length, before)
  assert(!service.calls.some((c) => c.post))
})
