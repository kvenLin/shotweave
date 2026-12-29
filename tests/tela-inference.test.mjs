import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { actionFixture } from './action-fixture.mjs'

async function fixture(t) {
  const api = await actionFixture(t, {
    engine: 'managed',
    engineVersion: '0.6.1',
    budget: '16gb',
    profile: 'nv',
  })
  const call = (name, opts) => api.invoke('agent', name, opts)
  const {
    project,
    shots: [shot],
  } = await call('create_project', {
    title: '渡口',
    ratio: '16:9',
    shots: [{ title: '入港', seconds: 4, english: 'A boat drifts past the pier.' }],
  })
  const ids = { project, shot }
  const inspect = (opts) => call('inspect_prompt', { ...ids, ...opts })
  const generate = (opts) => call('generate_shot', { ...ids, kind: 'video', ...opts })
  return { ...api, ids, call, inspect, generate }
}

test('Advanced inference is opt-in, guarded, and retry preserves the submitted plan', async (t) => {
  const { inspect, generate, call, cfg, inferenceArgs, invoke } = await fixture(t)
  assert.equal((await inspect({})).video.inference, undefined)
  const inference = { latent: true, spectral: 'speed' }
  const pre = await inspect({ inference })
  assert.deepEqual(inferenceArgs(pre.video.inference), ['--spectral', 'speed', '--decode=off'])
  await assert.rejects(generate({ inference }), /revision/)
  const queued = await generate({ revision: pre.revision, expectedPrompt: pre.prompt, inference })
  assert.match(queued.reviewWait, /分镜/)
  const job = { job: queued.job }
  const [first] = await call('list_jobs', job)
  assert.equal(first.video.budget, '16gb')
  assert.deepEqual(first.video.inference, pre.video.inference)
  await call('cancel_job', job)
  await assert.rejects(call('retry_job', job), /不支持/)
  const second = await invoke('human', 'retry_job', job)
  assert.deepEqual((await call('list_jobs', second))[0].video.inference, first.video.inference)
  await assert.rejects(inspect({ image: true, inference }), /只用于视频/)
  await assert.rejects(generate({ kind: 'enhance', inference }), /只用于视频/)
  await assert.rejects(inspect({ inference, continuity: { mode: 'long' } }), /Spectral/)
  await assert.rejects(inspect({ inference: { prefixNoise: 0.7 } }))
  await assert.rejects(inspect({ inference: { prefixNoise: 0.05 } }), /前缀噪声/)
  const c = { mode: 'long', windowFrames: 56, overlap: 22 }
  const noise = { prefixNoise: 0.05 }
  for (const blend of ['pin', 'warmup']) {
    const result = await inspect({ inference: noise, continuity: { ...c, blend } })
    assert.deepEqual(inferenceArgs(result.video.inference), ['--prefix-noise-aug', '0.05'])
  }
  await assert.rejects(inspect({ inference: noise, continuity: { ...c, blend: 'average' } }), /前缀噪声/)
  cfg.engineVersion = '0.5.25'
  await assert.rejects(inspect({ inference }), /独立 Tela/)
  assert.equal((await inspect({})).video.inference, undefined)
})

test('Latent extension preserves exact history, validates both inputs, rejects cropped takes and cleans scratch files', async (t) => {
  const api = await fixture(t)
  const { ids, inspect, dirOf, findProject, storeLatent, readHistory, latentPath, home } = api
  const p = findProject(ids.project),
    s = p.shots[0],
    id = randomUUID()
  const work = path.join(home, 'scratch')
  const media = 'media/' + id + '.mp4',
    file = path.join(dirOf(p.id), media)
  fs.mkdirSync(work, { recursive: true })
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, 'video')
  fs.writeFileSync(path.join(work, 'segment.safetensors'), 'abcd')
  const ctx = { signal: new AbortController().signal, report() {} }
  const generation = { size: '1248x704', quality: 'standard', frames: 90 }
  const latent = await storeLatent(p.id, id, work, generation, file, 1, ctx)
  const item = {
    id,
    file: media,
    name: '候选',
    review: 'pending',
    kind: 'video',
    duration: 90 / 24,
    generation,
  }
  api.addMedia(p, item, s, true)
  const c = { mode: 'extend', source: 'current', historyFrames: 39, seconds: 2 }
  const inference = { latent: true, prefixNoise: 0.05 }
  const inspectCut = (patch = {}, extra = {}) =>
    inspect({ inference, continuity: { ...c, ...patch }, ...extra })
  await assert.rejects(inspectCut(), /潜变量/)
  generation.latent = latent
  const pre = await inspectCut()
  const plan = pre.video.continuity
  assert.equal(plan.requestedFrames, 48)
  assert.equal(plan.added, 51)
  assert.equal(plan.outputFrames, 141)
  assert.deepEqual(api.continuityArgs(plan, 8, true), ['--extend', 'history.safetensors:39:tail'])
  const j = await api.generate({
    revision: pre.revision,
    expectedPrompt: pre.prompt,
    inference,
    continuity: c,
  })
  assert.equal(api.jobs.find((x) => x.id === j.job).recipe.origin.data.sha256, latent.sha256)
  await assert.rejects(inspectCut({ historyFrames: 22 }), /原声/)
  await assert.rejects(inspectCut({ audio: false }), /原声/)
  await assert.rejects(inspectCut({}, { quality: 'draft' }), /尺寸/)
  s.trimIn = 1 / 24
  await assert.rejects(inspectCut(), /重置剪点/)
  const normal = (await inspect({ continuity: c })).video.continuity
  assert.equal(normal.added, 48)
  assert.deepEqual(api.continuityArgs(normal, 8, true), ['--extend', 'history.mp4:39'])
  s.trimIn = 0
  const check = (hash) => readHistory(p.id, id, latent, hash, work, ctx)
  await assert.rejects(check('wrong'), /视频已变化/)
  await check(latent.mediaSha256)
  assert.equal(fs.readFileSync(path.join(work, 'history.safetensors'), 'utf8'), 'abcd')
  api.cleanLatents(work)
  assert.deepEqual(fs.readdirSync(work), [])
  fs.writeFileSync(latentPath(p.id, id), 'dcba')
  await assert.rejects(check(latent.mediaSha256), /校验不符/)
  fs.unlinkSync(latentPath(p.id, id))
  await assert.rejects(inspectCut(), /缺少原始潜变量/)
  assert.throws(() => latentPath(p.id, '../one', true), /ID/)
})

test('Only compare two accessible completed runs with pinned inputs; report all changed dimensions', async (t) => {
  const api = await fixture(t)
  const { ids, jobs, call, comparePerformance } = api
  const make = (ms, options = {}) => ({
    id: randomUUID(),
    action: 'video',
    state: 'done',
    ...ids,
    video: {
      engineVersion: '0.6.1',
      quant: 'nvfp4',
      performance: { input: 'same', renderMs: ms },
      ...options,
    },
  })
  const a = make(1000),
    b = make(800, { inference: { spectral: 'on' } })
  jobs.push(a, b)
  const compare = () => call('list_jobs', { compare: [a.id, b.id] })
  const report = await compare()
  assert.equal(report.timeChangePercent, -20)
  assert.deepEqual(report.changes, ['Spectral'])
  for (const [key, value] of [
    ['quant', 'int8'],
    ['engineVersion', '0.5.25'],
    ['steps', 7],
  ]) {
    const other = make(900, { [key]: value })
    assert(comparePerformance(a.video, other.video).comparable)
    assert(!comparePerformance(b.video, other.video).comparable)
  }
  b.video.performance.input = 'different'
  assert.equal((await compare()).timeChangePercent, undefined)
  assert(!comparePerformance({}, {}).comparable)
  b.state = 'running'
  await assert.rejects(compare(), /同一可读分镜/)
  b.state = 'done'
  await api.invoke('human', 'rights', { project: ids.project, rights: ['write'] })
  await assert.rejects(compare(), /同一可读分镜/)
})
