import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

// Opt-in end-to-end verification only. The isolated engine must already be installed.
// Never use an existing project or submit a second song after an uncertain outcome.
assert(
  process.argv.includes('--local-gpu'),
  'This test runs one local ACE and two H3 jobs. Supply --local-gpu.',
)
const home = fs.realpathSync(process.env.SHOTWEAVE_HOME || '')
const sandbox = path.dirname(home)
assert(
  path.basename(home) === 'home' &&
    path.basename(sandbox).startsWith('.test-mv-') &&
    path.dirname(sandbox) === fs.realpathSync(process.cwd()),
  'Use .test-mv-*/home in this checkout',
)
const port = Number(process.env.SHOTWEAVE_PORT)
assert(Number.isInteger(port) && port > 1024 && port < 65536 && port !== 17861)
const file = (name) => path.join(home, name)
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''))
const config = read(file('config.json'))
assert(!config.paused && config.engine === 'managed' && config.profile === 'nv' && config.budget === '16gb')
for (const [name, folder] of Object.entries({ data: 'projects', cache: 'cache', exports: 'exports' })) {
  const directory = file(folder)
  assert(!config[name] || path.resolve(config[name]) === directory)
  if (fs.existsSync(directory)) assert.equal(fs.realpathSync(directory), directory)
}
for (const jobs of ['.data/jobs.json', file('jobs.json')]) {
  if (fs.existsSync(jobs))
    assert(!read(jobs).some((j) => ['queued', 'running'].includes(j.state)), 'Queue busy')
}
const prior = await fetch('http://127.0.0.1:' + port + '/ping', {
  signal: AbortSignal.timeout(1500),
  redirect: 'error',
}).catch((e) => {
  if (e.cause?.code !== 'ECONNREFUSED') throw e
})
assert(!prior, 'Use an idle isolated port')
const gpu = () =>
  execFileSync('nvidia-smi', ['--query-gpu=memory.used,utilization.gpu', '--format=csv,noheader,nounits'], {
    encoding: 'utf8',
    windowsHide: true,
  })
    .trim()
    .split(',')
    .map(Number)
const [used, load] = gpu()
assert(used < 1024 && load < 15, 'GPU busy')
const output = file('music-smoke.json')
assert(!fs.existsSync(output), 'Check the existing native test before using another fresh test home')
const client = new Client({ name: 'shotweave-native-music-smoke', version: '1.0.0' })
let origin, project
const call = async (name, args = {}) => {
  const response = await client.callTool({ name, arguments: args })
  if (response.isError) throw Error(name + ' ' + response.content[0].text)
  return response.content[0].type === 'text' ? JSON.parse(response.content[0].text) : response.content
}
const ui = async (name, args = {}) => {
  assert(name === 'shutdown' || (project && args.project === project))
  const response = await fetch(origin + '/api', {
    method: 'POST',
    headers: { origin, 'X-ShotWeave': '1' },
    body: JSON.stringify({ name, args }),
  })
  const value = await response.json()
  assert(response.ok, value.error)
  return value
}
const get = () => call('get_project', { project })
async function observe(job, waiting) {
  let last = ''
  for (;;) {
    const [j] = await call('list_jobs', { job })
    if (j.message !== last) console.log(j.action, j.state, (last = j.message), j.gpu?.used)
    if (j.state === 'done') return j
    assert(['queued', 'running'].includes(j.state), j.message)
    if (waiting) {
      const [other] = await call('list_jobs', { job: waiting })
      if (other.state !== 'queued') {
        assert((await call('list_jobs', { job }))[0].state === 'done', 'Overlapping requests')
      }
    }
    await delay(1250)
  }
}
const shoot = async (shot) => {
  const args = { project, shot, quality: 'draft' }
  const { revision, prompt, video } = await call('inspect_prompt', args)
  console.log('shot', video.mode, video.selected, video.frames, video.music)
  return (await call('generate_shot', { ...args, kind: 'video', revision, expectedPrompt: prompt })).job
}
function compareAudio(master, film) {
  function decode(file) {
    const b = execFileSync(
      config.ffmpeg || 'ffmpeg',
      ['-v', 'error', '-nostdin', '-i', file, '-vn', '-ac', '1', '-ar', '48000', '-f', 'f32le', 'pipe:1'],
      { windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
    )
    return new Float32Array(b.buffer, b.byteOffset, b.length / 4)
  }
  const a = decode(master),
    b = decode(film)
  const measure = (start, end) => {
    let xx = 0,
      yy = 0,
      xy = 0
    for (let i = Math.round(start * 48000); i < Math.round(end * 48000); i++) {
      xx += a[i] ** 2
      yy += b[i] ** 2
      xy += a[i] * b[i]
    }
    // Do not invent a correlation when a fresh rendition happens to be silent at the cut.
    if (xx < 1e-6) return { start, end, silent: true }
    return { start, end, correlation: xy / Math.sqrt(xx * yy), gain: xy / xx }
  }
  return [measure(0, 4), measure(1.95, 2.05), measure(0, 2), measure(2, 4)]
}
const scene =
  'An amber origami sailboat glides to the right on a mountain stream at sunrise. Ripples scatter sparkling golden reflections.'
try {
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [path.resolve('dist/main.cjs'), 'mcp'],
      env: {
        ...process.env,
        TELA_OFFLINE: '1',
        HF_HUB_OFFLINE: '1',
        TRANSFORMERS_OFFLINE: '1',
        UV_OFFLINE: '1',
      },
    }),
  )
  const address = new URL((await call('open_studio', { page: 'music', show: false })).url)
  assert.equal(address.searchParams.get('page'), 'music')
  assert.equal(address.origin, read(file('bridge.json')).url)
  assert.equal(+address.port, port)
  origin = address.origin
  assert(!(await call('list_jobs')).some((j) => ['running', 'queued'].includes(j.state)))
  const created = await call('create_project', {
    title: '纸舟 · 串行验收',
    privateCast: true,
    ratio: '16:9',
    shots: [
      {
        title: '近水',
        description: '折纸帆船沿着溪流向右漂去',
        mode: 'text',
        seconds: 2,
        tuning: { timing: 'cover' },
        english: scene + ' Track the sailboat from the side, close to the water.',
      },
    ],
  })
  project = created.project
  const initial = await call('inspect_music', { project })
  assert(initial.ace.installed && !initial.ace.error && initial.ace.service === null, 'ACE not idle')
  const evidence = { project }
  fs.writeFileSync(output, JSON.stringify(evidence), { flag: 'wx' })
  const record = (fields) =>
    fs.writeFileSync(output, JSON.stringify(Object.assign(evidence, fields), null, 2))
  // Only this freshly created, disposable project uses simulated UI decisions.
  await ui('rights', { project, rights: ['read', 'write', 'generate_music', 'generate_video', 'export'] })
  const musicId = (
    await call('generate_music', {
      project,
      revision: (await get()).rev,
      name: '晨光 · 木琴版',
      duration: 4,
      bpm: 120,
      seed: 120763,
      caption:
        'Original short instrumental vignette. Delicate marimba taps and quiet plucked strings, warm bright sunrise on moving water, no vocals.',
    })
  ).job
  record({ musicId })
  const intro = created.shots[0]
  const firstId = await shoot(intro)
  record({ firstId })
  assert.equal((await call('list_jobs', { job: firstId }))[0].state, 'queued')
  const song = await observe(musicId, firstId)
  record({ song })
  assert(song.music.released)
  const first = await observe(firstId)
  record({ first })
  assert(Date.parse(first.started) >= Date.parse(song.updated))
  assert.equal((await call('inspect_music', { project })).ace.service, null)
  assert.equal(first.video.mode, 'text')
  let p = await get()
  const master = p.assets.find((a) => a.id === song.result)
  assert(master?.ace && master.review === 'pending' && !p.music && p.shots[0].take === first.result)
  assert.equal(
    (await call('inspect_voice', { project, asset: master.id, time: 0, seconds: 2 }))[0].type,
    'audio',
  )
  await call('edit_cut', { project, shot: intro, revision: p.rev, trimIn: 0, trimOut: 2 })
  await call('edit_music', {
    project,
    master: master.id,
    revision: (await get()).rev,
    guide: true,
    bpm: 120,
    beats: 4,
    visual: scene,
  })
  await ui('review', { project, asset: master.id, decision: 'approved' })
  const { plan, revision } = await call('inspect_music', { project })
  assert.deepEqual(
    plan.shots.map((s) => [s.start, s.end]),
    [[48, 96]],
  )
  const reference = await call('capture_reference', {
    project,
    revision,
    shot: intro,
    edge: 'out',
    offsetFrames: 0,
  })
  const {
    shots: [outro],
  } = await call('create_mv_shots', {
    project,
    revision: reference.revision,
    mode: 'reference',
    image: reference.asset,
  })
  const secondId = await shoot(outro)
  record({ secondId })
  const second = await observe(secondId)
  record({ second })
  assert.equal(second.video.mode, 'reference')
  assert(second.video.music.guide && second.video.music.start === 48 && second.video.music.lipSync === false)
  assert(second.video.references.some((r) => r.role === 'music' && r.asset === master.id))
  p = await get()
  for (const shot of p.shots) {
    assert.equal(shot.trimOut, 2)
    const report = await client.callTool({
      name: 'get_direction',
      arguments: { project, shot: shot.id, screen: { take: shot.take } },
    })
    assert(
      !report.isError &&
        report.content.some((c) => c.type === 'audio') &&
        report.content.some((c) => c.type === 'image'),
    )
    await ui('review', { project, shot: shot.id, decision: 'approved' })
  }
  await ui('review', { project, decision: 'approved' })
  p = await get()
  assert.deepEqual(p.blockers, [])
  const exported = await observe(
    (await call('export_film', { project, revision: p.rev, size: 720, confirm: true })).job,
  )
  const film = (await get()).exports.find((x) => x.id === exported.result)
  const streams = JSON.parse(
    execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', film.path], {
      windowsHide: true,
    }),
  ).streams
  assert.deepEqual(
    streams.map((x) => x.codec_type),
    ['video', 'audio'],
  )
  assert.equal(+streams[0].nb_frames, 96)
  assert.equal(+streams[1].sample_rate, 48000)
  assert.equal(+streams[1].duration, 4)
  const levels = compareAudio(file(path.join('projects', project, master.file)), film.path)
  record({ exported, film, levels, gpu: gpu() })
  console.log('Master mix and cut verification', levels)
  assert(
    !levels[0].silent &&
      levels.every((v) => v.silent || (v.correlation > 0.98 && Math.abs(v.gain - p.musicGain) < 0.04)),
  )
  assert(evidence.gpu[0] < 1024, 'Verify the remaining GPU load')
  console.log('Local music -> FL2VA -> Ref2VA -> MP4 passed', film.path, evidence.gpu)
} finally {
  if (
    origin &&
    read(file('bridge.json')).url === origin &&
    !(await call('list_jobs')).some((j) => ['running', 'queued'].includes(j.state))
  )
    await ui('shutdown')
  await client.close()
}
