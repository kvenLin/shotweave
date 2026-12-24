import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { actionFixture } from './action-fixture.mjs'

async function fixture(t, saved = {}) {
  const api = await actionFixture(t, saved)
  const call = (name, args) => api.invoke('agent', name, args)
  const { project, shots } = await call('create_project', {
    title: '自然表演',
    ratio: '2.39:1',
    look: 'Quiet studio realism, blue coastal night changing to a warm sunrise. Subtle lens falloff.',
    shots: [
      { title: '独白', roles: ['甲'], dialogue: '甲：到了。', english: 'She looks up.', seconds: 3.02 },
      { title: '听者', roles: ['甲', '乙'], dialogue: '乙：走吧。', english: 'He nods.' },
      { title: '无声', roles: ['乙'], english: 'He pauses.' },
      { title: '明示文生', mode: 'text', roles: ['乙'], english: 'He walks.' },
      { title: '明示首尾', mode: 'frames', roles: ['甲'], english: 'She reaches out.' },
      { title: '空镜', english: 'An empty road.' },
    ],
  })
  const p = api.findProject(project)
  const dir = path.join(api.dirOf(project), 'media')
  fs.mkdirSync(dir)
  const ids = Array.from({ length: 7 }, (_, i) => {
    const id = randomUUID()
    const kind = i === 6 ? 'audio' : 'image'
    const file = id + (kind === 'image' ? '.png' : '.wav')
    fs.writeFileSync(path.join(dir, file), 'fixture')
    p.assets.push({ id, file: 'media/' + file, kind, review: 'approved', name: String(i) })
    return id
  })
  api.commit(p)
  const at = (i) => ({ project, shot: shots[i] })
  const inspect = (i, args) => call('inspect_prompt', { ...at(i), ...args })
  const edit = (i, values) => call('edit_shot', { ...at(i), values })
  const read = () => api.findProject(project)
  return { api, ids, call, at, inspect, edit, read }
}

test('Natural performance defaults reach the paused queue with the same picture, voice and render plan as preview', async (t) => {
  const { api, ids, call, at, inspect, edit, read } = await fixture(t)
  const pics = ids.slice(0, 3)
  const binding = { first: '', last: '', extras: pics, voices: [{ role: '甲', audio: ids[6] }] }
  await edit(0, { binding })
  const { video, prompt, sentRefs, warn, revision } = await inspect(0)
  assert.equal(video.selected, 'ref_nv')
  assert.equal(video.frames, 73)
  assert.equal(video.quality, 'large')
  assert.equal(video.size, '1920x800')
  assert.equal(video.steps, 6)
  assert.equal(video.split, undefined)
  assert.deepEqual(video.sampling, {
    preset: 'pika',
    steps: 6,
    adapter: 'pika',
    sampler: 'lcm',
    cfg: 1,
    shift: '12/3',
    decoder: 'int8',
    knots: '1.0,0.972973,0.923077,0.8,0.571429,0.333333,0.0',
  })
  assert.equal(api.defaultQuality(read(), read().shots[0]), video.quality)
  assert.deepEqual(sentRefs, [...pics, ids[6]])
  assert.match(prompt, /wardrobe of <Picture 1>.*bearing from <Picture 2>/)
  assert.match(prompt, /<Picture 3> for the setting/)
  assert.match(prompt, /<Audio 1>.*timbre/)
  assert.match(prompt, /Quiet studio realism/)
  assert.match(prompt, /Subtle lens falloff/)
  assert.doesNotMatch(prompt, /sunrise/)
  assert.ok(warn.some((m) => m.includes('日夜过渡')))
  assert.doesNotMatch((await inspect(0, { image: true })).prompt, /sunrise/)
  assert.match(read().look, /sunrise/)
  const { job } = await call('generate_shot', { ...at(0), kind: 'video', revision, expectedPrompt: prompt })
  const [queued] = await call('list_jobs', { job })
  assert.equal(queued.state, 'queued')
  assert.deepEqual(queued.video, video)
  const recipe = api.jobs.find((j) => j.id === job).recipe
  assert.deepEqual(
    recipe.refs.map((a) => a.asset),
    sentRefs,
  )
  assert.equal(recipe.size, video.size)
  assert.equal(recipe.prompt, prompt)
  await call('cancel_job', { job })
})

test('Two actors keep their paired stills even if the second speaks first. Silent roles and legacy mode choices stay distinct', async (t) => {
  const { ids, inspect, edit, read } = await fixture(t)
  const extras = ids.slice(0, 6)
  const voices = [{ role: '乙', audio: ids[6] }]
  await edit(1, { binding: { first: '', last: '', extras, voices } })
  const pair = await inspect(1)
  assert.deepEqual(pair.sentRefs, ids)
  assert.match(pair.prompt, /speaker from <Picture 3>.*<Audio 1>/)
  assert.match(pair.prompt, /silent subject from <Picture 1>/)
  assert.match(pair.prompt, /<Picture 5> for positions.*<Picture 6> for the setting/)
  assert.equal((await inspect(2)).video.mode, 'reference')
  await edit(3, { dialogue: '乙：晚安。' })
  assert.equal((await inspect(3)).video.mode, 'text')
  const binding = { first: ids[0], last: ids[5], extras: ids.slice(1, 5), voices: [] }
  await edit(4, { binding })
  assert.deepEqual((await inspect(4)).sentRefs, [ids[0], ids[5]])
  await edit(4, { mode: 'reference' })
  assert.deepEqual((await inspect(4)).sentRefs, extras)
  assert.deepEqual(read().shots[4].binding, binding)
  const landscape = await inspect(5)
  assert.equal(landscape.video.mode, 'text')
  assert.equal(landscape.video.quality, 'standard')
  await edit(5, { roles: ['乙'] })
  assert.equal((await inspect(5)).video.quality, 'large')
})

test('Existing precision, budget, selected take, explicit size, custom sampling and handwritten prompts override new defaults', async (t) => {
  const { api, inspect, edit, read } = await fixture(t, { profile: 'fl', budget: '16gb' })
  const original = await inspect(0)
  assert.equal(original.video.selected, 'ref')
  assert.equal(original.video.budget, '16gb')
  const prompt = original.prompt + '\nNight fades into sunrise.'
  await edit(0, { prompt, model: 'int8', tuning: { preset: 'base', decoder: 'fp16' } })
  const altered = await inspect(0, { quality: 'draft' })
  assert.equal(altered.prompt, prompt)
  assert.equal(altered.video.size, '608x256')
  assert.equal(altered.video.selected, 'ref_int8')
  assert.equal(altered.video.steps, 25)
  assert.equal(altered.video.sampling.decoder, 'fp16')
  const p = read()
  delete p.shots[0].modeSource
  assert.equal((await inspect(0)).video.quality, 'standard')
  p.shots[0].prompt = ''
  const legacy = await inspect(0)
  assert.match(legacy.prompt, /dark irises/)
  assert.match(legacy.prompt, /blue coastal night changing to a warm sunrise/)
  p.shots[0].take = randomUUID()
  p.assets.push({ id: p.shots[0].take, generation: { quality: 'large' } })
  assert.equal((await inspect(0)).video.quality, 'large')
  assert.equal((await inspect(0, { quality: 'standard' })).video.quality, 'standard')
  assert.equal(api.shotLook('从夜色到清晨，柔和逆光。'), '柔和逆光')
  await edit(1, { english: 'Night turns into dawn.' })
  const sunrise = await inspect(1)
  assert.match(sunrise.prompt, /Night turns into dawn/)
  assert.doesNotMatch(sunrise.prompt, /one consistent time/)
})
test('Acting plan binds the silent listener after reordered speakers and keeps preview identical to the queued text', async (t) => {
  const { api, ids, call, at, inspect, edit, read } = await fixture(t)
  const binding = { first: '', last: '', extras: ids.slice(0, 6), voices: [{ role: '乙', audio: ids[6] }] }
  await edit(1, { binding })
  const before = await inspect(1)
  const acting = {
    intent: '挽留',
    scene: '车站',
    scale: 'close',
    skin: 'rain',
    light: 'Cool side light.',
    move: 'still',
    blocking: 'S2 stands on the left.',
    beats: [
      {
        role: '甲',
        line: 1,
        word: '吧',
        gaze: 'At his sleeve.',
        action: 'Fingers let go.',
        au: ['AU4', 'AU7'],
        exit: 'Still looking down.',
      },
    ],
  }
  await edit(1, { acting })
  const { prompt, video, sentRefs, revision, direction } = await inspect(1)
  assert.deepEqual(direction.acting, acting)
  assert.deepEqual(sentRefs, ids)
  assert.equal(video.revision, before.video.revision + 1)
  assert.deepEqual(video, { ...before.video, revision })
  assert.match(
    prompt,
    /Around [0-9.]+s, <Subject 2> \(S2\) Gaze: At his sleeve.*Fingers let go.*eyelids narrow/,
  )
  assert.match(prompt, /rain beads.*anchored/)
  assert.doesNotMatch(prompt, /挽留|AU4|AU7/)
  assert.equal(prompt.split('走吧。').length, 2)
  assert.deepEqual(read().shots[1].binding, binding)
  const image = await inspect(1, { target: 'first' })
  assert.match(image.prompt, /rain beads/)
  assert.doesNotMatch(image.prompt, /Still looking down/)
  assert.match((await inspect(1, { target: 'last' })).prompt, /Still looking down/)
  const { job } = await call('generate_shot', { ...at(1), kind: 'video', revision, expectedPrompt: prompt })
  assert.equal(api.jobs.find((j) => j.id === job).recipe.prompt, prompt)
})
test('Acting checks flag conflicts and invalidate stale advice without rewriting a locked prompt', async (t) => {
  const { edit, inspect, at, call } = await fixture(t)
  const original = await inspect(0)
  const check = async () => (await call('assess_shots', at(0))).shots[0]
  await call('write_assessment', {
    ...at(0),
    fingerprint: (await check()).fingerprint,
    first: 'keep',
    last: 'optional',
    reason: '核对过起幅',
  })
  await edit(0, {
    acting: {
      scene: '甲',
      propOut: '右手杯子',
      scale: 'wide',
      skin: 'sweat',
      beats: [{ role: '甲', at: 0.1, action: 'He nods.', au: ['AU4'] }],
    },
  })
  assert.ok((await check()).stale)
  const wide = await inspect(0)
  assert.match(wide.warn.join(' '), /远景略去/)
  assert.doesNotMatch(wide.prompt, /brows draw|hairline/)
  await edit(1, {
    acting: {
      scene: '甲',
      propIn: '左手杯子',
      beats: [
        { role: '乙', word: '明天', line: 1, action: 'Wrong cue.' },
        { role: '丙', at: 28, action: 'Phantom.' },
      ],
    },
  })
  const bad = await inspect(1)
  assert.doesNotMatch(bad.prompt, /Wrong cue|Phantom/)
  for (const pattern of [/持物记录不同/, /触发词/, /未登记/, /超出本镜/])
    assert.match(bad.checks.issues.join(' '), pattern)
  await edit(0, { prompt: original.prompt })
  assert.equal((await inspect(0)).prompt, original.prompt)
  await edit(0, { acting: null, prompt: '' })
  assert.equal((await inspect(0)).prompt, original.prompt)
})
test('Short interruptions are opt-in and invalid cues cannot inject H3 tags or replay in windows', async (t) => {
  const { edit, inspect } = await fixture(t)
  await edit(1, { dialogue: '甲：你听我说。\n乙：够了。', seconds: 7 })
  const normal = await inspect(1)
  await edit(1, { acting: { interrupt: 2 } })
  const cross = await inspect(1)
  assert.match(cross.prompt, /cuts in briefly/)
  assert.doesNotMatch(cross.prompt, /No overlap/)
  assert.equal(
    (normal.direction.estimate.beats[1].at - cross.direction.estimate.beats[1].at).toFixed(1),
    '0.5',
  )
  for (const b of [
    { action: '<d>bad</d>' },
    { event: 'A || B' },
    { au: ['AU88'] },
    { au: ['AU4', 'AU4'] },
    { action: '不写中文' },
  ])
    await assert.rejects(edit(1, { acting: { beats: [{ role: '甲', ...b }] } }))
  await edit(2, {
    english: 'He pauses.||He leaves.',
    acting: { beats: [{ role: '乙', action: 'Repeat me.' }] },
  })
  const long = await inspect(2)
  assert.doesNotMatch(long.prompt, /Repeat me/)
  assert.match(long.warn.join(' '), /分窗/)
})
